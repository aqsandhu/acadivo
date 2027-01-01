import { buildApp, makeSchool, seedAcademics, School, auth, prisma, notificationsFor } from "./communication.fixtures";
import request from "supertest";
import fs from "fs";
import path from "path";

const app = buildApp();
let sc: School;
let other: School;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  await seedAcademics(sc);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const pdfBuffer = (res: request.Response) => res.body as Buffer;
const binary = (req: request.Test) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

describe("Report system — parent request → teacher fills → PDF → parent downloads", () => {
  let reqId: string;

  it("parent requests a report from the child's teacher with one action", async () => {
    const res = await request(app)
      .post("/api/v1/report/requests")
      .set(auth(sc.parent1))
      .send({ studentId: sc.s1.id, teacherId: sc.mathTeacher.id, reportType: "PROGRESS", note: "Please share how Sara is doing in maths" });
    expect(res.status).toBe(201);
    reqId = res.body.data.id;
    expect(res.body.data).toMatchObject({ status: "PENDING", reportType: "PROGRESS", parentNote: "Please share how Sara is doing in maths", hasPdf: false });
    const notes = await notificationsFor(sc.mathTeacher.id);
    // LA1: every client opens the teacher's report requests with this, not a chat with the parent.
    expect(notes.some((n) => (n.data as { kind?: string } | null)?.kind === "REPORT_REQUESTED")).toBe(true);
    const n = notes.find((x) => (x.data as any)?.reportRequestId === reqId);
    expect(n?.title).toBe("Report requested");
    expect(n?.priority).toBe("HIGH");
  });

  it("rejects duplicates, other people's children and teachers who don't teach the child", async () => {
    const dup = await request(app).post("/api/v1/report/requests").set(auth(sc.parent1)).send({ studentId: sc.s1.id, teacherId: sc.mathTeacher.id });
    expect(dup.status).toBe(409);
    expect((await request(app).post("/api/v1/report/requests").set(auth(sc.parent1)).send({ studentId: sc.s2.id, teacherId: sc.mathTeacher.id })).status).toBe(403);
    const wrongTeacher = await request(app).post("/api/v1/report/requests").set(auth(sc.parent3)).send({ studentId: sc.s3.id, teacherId: sc.mathTeacher.id });
    expect(wrongTeacher.status).toBe(403);
    expect((await request(app).post("/api/v1/report/requests").set(auth(sc.parent1)).send({ studentId: sc.s1.id, teacherId: other.mathTeacher.id })).status).toBe(404);
    expect((await request(app).post("/api/v1/report/requests").set(auth(sc.mathTeacher)).send({ studentId: sc.s1.id, teacherId: sc.mathTeacher.id })).status).toBe(403);
    expect((await request(app).post("/api/v1/report/requests").set(auth(sc.parent1)).send({ studentId: sc.s1.id, teacherId: sc.classTeacher.id, reportType: "WEEKLY" })).status).toBe(400);
  });

  it("teacher sees pending requests addressed to them only", async () => {
    const list = await request(app).get("/api/v1/report/requests?status=PENDING").set(auth(sc.mathTeacher));
    expect(list.body.data.map((r: any) => r.id)).toEqual([reqId]);
    expect(list.body.data[0].student.user.id).toBe(sc.s1.id);
    expect((await request(app).get("/api/v1/report/requests").set(auth(sc.otherTeacher))).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/report/requests/${reqId}`).set(auth(sc.otherTeacher))).status).toBe(404);
    expect((await request(app).get(`/api/v1/report/requests/${reqId}`).set(auth(sc.s1))).status).toBe(404); // not ready yet
  });

  it("prefill pulls attendance, results and homework automatically", async () => {
    const res = await request(app).get(`/api/v1/report/requests/${reqId}/prefill`).set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    const s = res.body.data.summary;
    expect(s.attendance).toMatchObject({ totalDays: 5, present: 3, late: 1, absent: 1, percentage: 80 });
    expect(s.academics.source).toBe("RESULT");
    expect(s.academics.subjects.map((x: any) => x.subject).sort()).toEqual(["English", "Mathematics"]);
    expect(s.academics.overall).toMatchObject({ obtained: 160, total: 200, percentage: 80, grade: "A" });
    expect(s.homework).toMatchObject({ assigned: 1, submitted: 1, completionRate: 100 });
  });

  it("validates the teacher's form", async () => {
    const bad = await request(app).post(`/api/v1/report/requests/${reqId}/complete`).set(auth(sc.mathTeacher)).send({ behaviourRating: 6, remarks: "ok ok" });
    expect(bad.status).toBe(400);
    const range = await request(app)
      .post(`/api/v1/report/requests/${reqId}/complete`)
      .set(auth(sc.mathTeacher))
      .send({ behaviourRating: 4, remarks: "Good", from: "2026-12-01", to: "2026-01-01" });
    expect(range.status).toBe(400);
    expect((await request(app).post(`/api/v1/report/requests/${reqId}/complete`).set(auth(sc.classTeacher)).send({ behaviourRating: 4, remarks: "Good work" })).status).toBe(404);
  });

  it("teacher completes it → PDF stored → parents and student notified", async () => {
    const res = await request(app)
      .post(`/api/v1/report/requests/${reqId}/complete`)
      .set(auth(sc.mathTeacher))
      .send({
        behaviourRating: 5,
        remarks: "Sara is attentive and solves problems quickly. سارہ بہت محنتی ہے۔",
        strengths: "Mental maths",
        improvements: "Show working steps",
        subjectRemarks: { [sc.math.id]: "Excellent" },
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "COMPLETED", hasPdf: true, behaviourRating: 5, pdfUrl: `/api/v1/report/requests/${reqId}/pdf` });
    expect(res.body.data.report.behaviour.label).toBe("Excellent");
    expect(res.body.data.report.academics.subjects.find((x: any) => x.subject === "Mathematics").remarks).toBe("Excellent");

    const p = await notificationsFor(sc.parent1.id);
    expect(p.some((n) => n.type === "REPORT_READY" && (n.data as any)?.reportRequestId === reqId)).toBe(true);
    const st = await notificationsFor(sc.s1.id);
    expect(st.some((n) => n.type === "REPORT_READY")).toBe(true);
  });

  it("parent downloads the PDF; ownership enforced", async () => {
    const res = await binary(request(app).get(`/api/v1/report/requests/${reqId}/pdf`).set(auth(sc.parent1)));
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="progress-report-STD-.*\.pdf"/);
    const buf = pdfBuffer(res);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(3000);

    expect((await binary(request(app).get(`/api/v1/report/requests/${reqId}/pdf`).set(auth(sc.s1)))).status).toBe(200);
    expect((await binary(request(app).get(`/api/v1/report/requests/${reqId}/pdf`).set(auth(sc.principal)))).status).toBe(200);
    for (const u of [sc.s2, sc.parent2, sc.otherTeacher, other.principal]) {
      expect((await request(app).get(`/api/v1/report/requests/${reqId}/pdf`).set(auth(u))).status).toBe(404);
    }
  });

  it("regenerates the PDF if storage lost the file", async () => {
    const dir = process.env.REPORT_STORAGE_DIR!;
    const file = path.join(dir, sc.tenantId, `${reqId}.pdf`);
    expect(fs.existsSync(file)).toBe(true);
    fs.unlinkSync(file);
    const res = await binary(request(app).get(`/api/v1/report/requests/${reqId}/pdf?inline=true`).set(auth(sc.parent1)));
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^inline/);
    expect(fs.existsSync(file)).toBe(true);
  });

  it("parent and student lists show the completed report", async () => {
    const p = await request(app).get("/api/v1/report/requests").set(auth(sc.parent1));
    expect(p.body.data.map((r: any) => r.id)).toContain(reqId);
    const s = await request(app).get("/api/v1/report/requests").set(auth(sc.s1));
    expect(s.body.data.map((r: any) => r.id)).toEqual([reqId]);
    expect((await request(app).get(`/api/v1/report/requests?studentId=${sc.s2.id}`).set(auth(sc.parent1))).status).toBe(403);
  });

  it("teacher may decline a request; parent is told why", async () => {
    const r = await request(app).post("/api/v1/report/requests").set(auth(sc.parent1)).send({ studentId: sc.s1.id, teacherId: sc.classTeacher.id, reportType: "BEHAVIOR" });
    expect(r.status).toBe(201);
    const rej = await request(app).post(`/api/v1/report/requests/${r.body.data.id}/reject`).set(auth(sc.classTeacher)).send({ reason: "Report cards are issued next week" });
    expect(rej.body.data).toMatchObject({ status: "REJECTED", rejectionReason: "Report cards are issued next week" });
    expect((await notificationsFor(sc.parent1.id)).some((n) => (n.data as any)?.kind === "REPORT_REJECTED")).toBe(true);
    expect((await request(app).post(`/api/v1/report/requests/${r.body.data.id}/reject`).set(auth(sc.classTeacher)).send({ reason: "again" })).status).toBe(400);
    expect((await request(app).get(`/api/v1/report/requests/${r.body.data.id}/pdf`).set(auth(sc.parent1))).status).toBe(404);
  });

  it("teacher creates a progress report on their own and sends it to the parent", async () => {
    const res = await request(app)
      .post("/api/v1/report/progress")
      .set(auth(sc.mathTeacher))
      .send({ studentId: sc.s2.id, reportType: "PROGRESS", behaviourRating: 3, remarks: "Bilal needs to practise tables daily." });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: "COMPLETED", isTeacherInitiated: true, hasPdf: true });
    expect(res.body.data.report.academics.source).toBe("MARKS");
    expect((await notificationsFor(sc.parent2.id)).some((n) => n.type === "REPORT_READY")).toBe(true);
    expect((await binary(request(app).get(`/api/v1/report/requests/${res.body.data.id}/pdf`).set(auth(sc.parent2)))).status).toBe(200);

    const noParent = await request(app).post("/api/v1/report/progress").set(auth(sc.mathTeacher)).send({ studentId: sc.s5.id, behaviourRating: 3, remarks: "Fine work" });
    expect(noParent.status).toBe(422);
    const notMine = await request(app).post("/api/v1/report/progress").set(auth(sc.mathTeacher)).send({ studentId: sc.s3.id, behaviourRating: 3, remarks: "Fine work" });
    expect(notMine.status).toBe(403);
  });

  it("student summary is scoped", async () => {
    expect((await request(app).get(`/api/v1/report/students/${sc.s1.id}/summary`).set(auth(sc.mathTeacher))).status).toBe(200);
    expect((await request(app).get(`/api/v1/report/students/${sc.s1.id}/summary`).set(auth(sc.parent1))).status).toBe(200);
    expect((await request(app).get(`/api/v1/report/students/${sc.s1.id}/summary`).set(auth(sc.parent2))).status).toBe(403);
    expect((await request(app).get(`/api/v1/report/students/${sc.s3.id}/summary`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).get(`/api/v1/report/students/${sc.s1.id}/summary`).set(auth(sc.s2))).status).toBe(403);
  });
});

describe("Report grades use the school's own grading formula", () => {
  // Without a published result for the year, the report grades raw marks: s1 has maths 18/20 (90%)
  // and English 13/20 (65%), overall 31/40 = 77.5%.
  const noResultYear = "1999-2000";

  it("uses the built-in Pakistani board scheme when the school has not set one", async () => {
    const { buildSummary } = await import("../src/modules/report/report.service");
    const s = await buildSummary(sc.tenantId, sc.s1.id, { academicYear: noResultYear });
    expect(s.academics.source).toBe("MARKS");
    const byName = Object.fromEntries(s.academics.subjects.map((x: any) => [x.subject, x.grade]));
    expect(byName).toEqual({ Mathematics: "A1", English: "B" });
    expect(s.academics.overall).toMatchObject({ obtained: 31, total: 40, grade: "A" });
  });

  it("uses the administration's grading scheme when one is set", async () => {
    const scheme = await prisma.gradingScheme.create({
      data: {
        tenantId: sc.tenantId,
        name: "School formula",
        isDefault: true,
        academicYear: noResultYear,
        passPercentage: 60,
        grades: [
          { grade: "Distinction", minPercentage: 85, maxPercentage: 100, gpa: 4 },
          { grade: "Credit", minPercentage: 60, maxPercentage: 84.99, gpa: 3 },
          { grade: "Fail", minPercentage: 0, maxPercentage: 59.99, gpa: 0 },
        ],
      },
    });
    try {
      const { buildSummary } = await import("../src/modules/report/report.service");
      const s = await buildSummary(sc.tenantId, sc.s1.id, { academicYear: noResultYear });
      const byName = Object.fromEntries(s.academics.subjects.map((x: any) => [x.subject, x.grade]));
      expect(byName).toEqual({ Mathematics: "Distinction", English: "Credit" });
      expect(s.academics.overall?.grade).toBe("Credit");
    } finally {
      await prisma.gradingScheme.delete({ where: { id: scheme.id } });
    }
  });
});
