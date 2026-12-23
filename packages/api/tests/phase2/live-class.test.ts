/**
 * Online classes (/api/v1/live-classes): scheduling, recurrence, clashes, premium gate,
 * role + ownership checks, join window + Jitsi link, auto/manual attendance, reminders cron,
 * principal overview and cross-tenant isolation. Runs against the full app.
 */
import { makeSchool, School, auth, prisma } from "../communication.fixtures";
import { app, request } from "../helpers";
import { sendLiveClassReminders } from "../../src/modules/live-class/live-class.service";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { invalidateEntitlements } from "../../src/modules/billing/entitlements";

const API = "/api/v1/live-classes";
const MIN = 60000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

let sc: School;
let other: School;
let free: School;

async function paidPlan(tenantId: string) {
  await prisma.tenant.update({ where: { id: tenantId }, data: { subscriptionPlan: "BASIC", subscriptionExpiry: new Date(Date.now() + 30 * 86400000) } });
  invalidateEntitlements(tenantId);
}

const base = () => ({ classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Fractions live", description: "Bring your notebook", startAt: iso(60 * MIN), endAt: iso(100 * MIN) });

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  free = await makeSchool();
  await paidPlan(sc.tenantId);
  await paidPlan(other.tenantId);
});

describe("premium gate", () => {
  it("a school without the ONLINE_CLASSES feature gets 402 FEATURE_NOT_IN_PLAN", async () => {
    const res = await request(app).get(API).set(auth(free.s1));
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    const create = await request(app).post(API).set(auth(free.mathTeacher)).send({ ...base(), classId: free.class1.id, sectionId: free.sectionA.id, subjectId: free.math.id });
    expect(create.status).toBe(402);
  });
});

describe("scheduling", () => {
  let id: string;
  it("subject teacher schedules a Jitsi class; students + parents of the section are notified", async () => {
    notifyLog.length = 0;
    const res = await request(app).post(API).set(auth(sc.mathTeacher)).send(base());
    expect(res.status).toBe(201);
    id = res.body.data.id;
    expect(res.body.data.provider).toBe("JITSI");
    expect(res.body.data.status).toBe("SCHEDULED");
    expect(res.body.data.subject.name).toBe("Mathematics");
    expect(JSON.stringify(res.body)).not.toMatch(/roomName|meet\.jit\.si/); // no room leak before the window
    const n = notifyLog.find((x) => x.data?.liveClassId === id)!;
    expect(new Set(n.userIds)).toEqual(new Set([sc.s1.id, sc.s2.id, sc.s5.id, sc.parent1.id, sc.parent2.id]));
    const row = await prisma.liveClass.findUniqueOrThrow({ where: { id } });
    expect(row.roomName).toMatch(/^Acadivo[0-9a-f]{32}$/);
  });

  it("refuses: teacher not assigned, wrong section, student role, past start, end before start, non-https link, clashes", async () => {
    expect((await request(app).post(API).set(auth(sc.otherTeacher)).send(base())).status).toBe(403);
    expect((await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), sectionId: sc.sectionB.id })).status).toBe(403);
    expect((await request(app).post(API).set(auth(sc.s1)).send(base())).body.error.code).toBe("RBAC_FORBIDDEN");
    expect((await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), startAt: iso(-60 * MIN), endAt: iso(-10 * MIN) })).status).toBe(400);
    expect((await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), startAt: iso(200 * MIN), endAt: iso(150 * MIN) })).status).toBe(400);
    expect((await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), provider: "EXTERNAL", externalUrl: "http://zoom.us/j/1" })).status).toBe(400);
    expect((await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), provider: "EXTERNAL", externalUrl: "javascript:alert(1)" })).status).toBe(400);
    const clash = await request(app).post(API).set(auth(sc.mathTeacher)).send({ ...base(), startAt: iso(70 * MIN), endAt: iso(90 * MIN) });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe("LIVE_CLASS_CONFLICT");
    // same section, different teacher (class teacher, English) at the same time → section clash
    const sectionClash = await request(app).post(API).set(auth(sc.classTeacher)).send({ ...base(), subjectId: sc.english.id, startAt: iso(80 * MIN), endAt: iso(110 * MIN) });
    expect(sectionClash.status).toBe(409);
  });

  it("weekly recurrence creates one series; external Zoom/Meet link accepted (https)", async () => {
    const res = await request(app).post(API).set(auth(sc.classTeacher)).send({ ...base(), subjectId: sc.english.id, title: "English weekly", startAt: iso(2 * 86400000), endAt: iso(2 * 86400000 + 45 * MIN), repeatWeeks: 4, provider: "EXTERNAL", externalUrl: "https://meet.google.com/abc-defg-hij" });
    expect(res.status).toBe(201);
    expect(res.body.data.occurrences).toBe(4);
    const rows = await prisma.liveClass.findMany({ where: { seriesId: res.body.data.seriesId } });
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.provider === "EXTERNAL" && r.roomName === null)).toBe(true);
    // move the whole series by an hour, then cancel the last two
    const sorted = rows.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    const moved = await request(app).patch(`${API}/${sorted[0].id}`).set(auth(sc.classTeacher)).send({ startAt: new Date(sorted[0].startAt.getTime() + 60 * MIN).toISOString(), applyToSeries: true });
    expect(moved.status).toBe(200);
    expect(moved.body.data.updatedCount).toBe(4);
    const after = await prisma.liveClass.findUniqueOrThrow({ where: { id: sorted[3].id } });
    expect(after.startAt.getTime()).toBe(sorted[3].startAt.getTime() + 60 * MIN);
    const cancel = await request(app).post(`${API}/${sorted[2].id}/cancel`).set(auth(sc.classTeacher)).send({ reason: "Exams", applyToSeries: true });
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.cancelled).toBe(2);
  });

  it("only the owner teacher (or management) can edit / cancel; recording link must be https", async () => {
    expect((await request(app).patch(`${API}/${id}`).set(auth(sc.classTeacher)).send({ title: "Hijack" })).status).toBe(403);
    expect((await request(app).post(`${API}/${id}/cancel`).set(auth(sc.otherTeacher)).send({})).status).toBe(403);
    expect((await request(app).patch(`${API}/${id}`).set(auth(sc.mathTeacher)).send({ recordingUrl: "ftp://x/y" })).status).toBe(400);
    const ok = await request(app).patch(`${API}/${id}`).set(auth(sc.principal)).send({ description: "Updated by principal" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.description).toBe("Updated by principal");
  });
});

describe("viewing", () => {
  it("students see their section's classes, parents their children's, other sections nothing", async () => {
    const s1 = await request(app).get(API).set(auth(sc.s1));
    expect(s1.status).toBe(200);
    expect(s1.body.data.some((c: any) => c.title === "Fractions live")).toBe(true);
    const s3 = await request(app).get(API).set(auth(sc.s3));
    expect(s3.body.data).toHaveLength(0);
    const p1 = await request(app).get(API).set(auth(sc.parent1));
    const item = p1.body.data.find((c: any) => c.title === "Fractions live");
    expect(item.forStudents.map((s: any) => s.id)).toEqual([sc.s1.id]);
    const p3 = await request(app).get(API).set(auth(sc.parent3));
    expect(p3.body.data).toHaveLength(0);
    expect((await request(app).get(API).query({ studentId: sc.s3.id }).set(auth(sc.parent1))).status).toBe(403);
    const lc = await prisma.liveClass.findFirstOrThrow({ where: { tenantId: sc.tenantId, title: "Fractions live" } });
    expect((await request(app).get(`${API}/${lc.id}`).set(auth(sc.s3))).status).toBe(403);
    expect((await request(app).get(`${API}/${lc.id}`).set(auth(sc.parent3))).status).toBe(403);
    expect((await request(app).get(`${API}/${lc.id}`).set(auth(sc.otherTeacher))).status).toBe(403);
    expect((await request(app).get(`${API}/${lc.id}`).set(auth(sc.parent1))).status).toBe(200);
  });

  it("cross-tenant: another school's users get 404 for every object route and see nothing in lists", async () => {
    const lc = await prisma.liveClass.findFirstOrThrow({ where: { tenantId: sc.tenantId, title: "Fractions live" } });
    for (const u of [other.principal, other.mathTeacher, other.s1, other.parent1]) {
      expect((await request(app).get(`${API}/${lc.id}`).set(auth(u))).status).toBe(404);
      expect((await request(app).post(`${API}/${lc.id}/join`).set(auth(u)).send({})).status).toBe(404);
    }
    expect((await request(app).patch(`${API}/${lc.id}`).set(auth(other.principal)).send({ title: "Hacked" })).status).toBe(404);
    expect((await request(app).post(`${API}/${lc.id}/cancel`).set(auth(other.mathTeacher)).send({})).status).toBe(404);
    expect((await request(app).get(`${API}/${lc.id}/attendance`).set(auth(other.principal))).status).toBe(404);
    const list = await request(app).get(API).query({ when: "all" }).set(auth(other.principal));
    expect(list.body.data).toHaveLength(0);
    // a teacher of another school cannot schedule into this school's class
    expect((await request(app).post(API).set(auth(other.mathTeacher)).send(base())).status).toBe(404);
  });
});

describe("join window, Jitsi link and attendance", () => {
  let lcId: string;
  beforeAll(async () => {
    // a class that started 15 minutes ago (inserted directly: the API refuses past start times)
    const lc = await prisma.liveClass.create({
      data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Now live", startAt: new Date(Date.now() - 15 * MIN), endAt: new Date(Date.now() + 30 * MIN), roomName: `AcadivoTestRoom${sc.code}` },
    });
    lcId = lc.id;
  });

  it("join link only inside the window", async () => {
    const future = await prisma.liveClass.findFirstOrThrow({ where: { tenantId: sc.tenantId, title: "Fractions live" } });
    const early = await request(app).post(`${API}/${future.id}/join`).set(auth(sc.s1)).send({});
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("LIVE_CLASS_NOT_OPEN");
  });

  it("teacher joins as moderator (class becomes LIVE); student joins late → LATE; parent joins on behalf of child", async () => {
    const t = await request(app).post(`${API}/${lcId}/join`).set(auth(sc.mathTeacher)).send({});
    expect(t.status).toBe(200);
    expect(t.body.data.moderator).toBe(true);
    expect(t.body.data.url).toMatch(/^https:\/\/meet\.jit\.si\/AcadivoTestRoom/);
    expect(t.headers["cache-control"]).toBe("no-store");
    expect((await prisma.liveClass.findUniqueOrThrow({ where: { id: lcId } })).status).toBe("LIVE");

    const s = await request(app).post(`${API}/${lcId}/join`).set(auth(sc.s1)).send({});
    expect(s.status).toBe(200);
    expect(s.body.data.moderator).toBe(false);
    expect(s.body.data.attendance).toEqual({ studentId: sc.s1.id, status: "LATE" });
    expect(s.body.data.url).toContain("startWithAudioMuted");

    const p = await request(app).post(`${API}/${lcId}/join`).set(auth(sc.parent2)).send({});
    expect(p.status).toBe(200);
    expect(p.body.data.attendance.studentId).toBe(sc.s2.id);
    // parent may not credit someone else's child; other teachers / other sections cannot join
    expect((await request(app).post(`${API}/${lcId}/join`).set(auth(sc.parent2)).send({ studentId: sc.s1.id })).status).toBe(403);
    expect((await request(app).post(`${API}/${lcId}/join`).set(auth(sc.classTeacher)).send({})).status).toBe(403);
    expect((await request(app).post(`${API}/${lcId}/join`).set(auth(sc.s3)).send({})).status).toBe(403);
    // principal observes (not counted)
    const pr = await request(app).post(`${API}/${lcId}/join`).set(auth(sc.principal)).send({});
    expect(pr.status).toBe(200);
    expect(pr.body.data.displayName).toMatch(/Observer/);
  });

  it("JWT-secured self-hosted Jitsi: link carries a room-bound token", async () => {
    process.env.JITSI_DOMAIN = "video.school.example.pk";
    process.env.JITSI_APP_ID = "acadivo";
    process.env.JITSI_APP_SECRET = "test-secret-test-secret-test-secret";
    try {
      const s = await request(app).post(`${API}/${lcId}/join`).set(auth(sc.s1)).send({});
      expect(s.body.data.url).toMatch(/^https:\/\/video\.school\.example\.pk\/AcadivoTestRoom[^?]*\?jwt=/);
      const payload = JSON.parse(Buffer.from(s.body.data.jwt.split(".")[1], "base64url").toString());
      expect(payload).toMatchObject({ iss: "acadivo", room: `AcadivoTestRoom${sc.code}`, moderator: false });
    } finally {
      delete process.env.JITSI_DOMAIN;
      delete process.env.JITSI_APP_ID;
      delete process.env.JITSI_APP_SECRET;
    }
  });

  it("teacher sees roster with auto attendance, corrects it manually, ends the class", async () => {
    const r = await request(app).get(`${API}/${lcId}/attendance`).set(auth(sc.mathTeacher));
    expect(r.status).toBe(200);
    expect(r.body.data.summary).toMatchObject({ total: 3, late: 2, notJoined: 1 });
    const s1 = r.body.data.students.find((x: any) => x.studentId === sc.s1.id);
    expect(s1.joinCount).toBe(2);
    expect((await request(app).get(`${API}/${lcId}/attendance`).set(auth(sc.s1))).body.error.code).toBe("RBAC_FORBIDDEN");
    expect((await request(app).get(`${API}/${lcId}/attendance`).set(auth(sc.otherTeacher))).status).toBe(403);
    // class teacher of the section may see it
    expect((await request(app).get(`${API}/${lcId}/attendance`).set(auth(sc.classTeacher))).status).toBe(200);

    const bad = await request(app).put(`${API}/${lcId}/attendance`).set(auth(sc.mathTeacher)).send({ entries: [{ studentId: sc.s3.id, status: "PRESENT" }] });
    expect(bad.status).toBe(400);
    const m = await request(app).put(`${API}/${lcId}/attendance`).set(auth(sc.mathTeacher)).send({ entries: [{ studentId: sc.s1.id, status: "PRESENT" }, { studentId: sc.s5.id, status: "EXCUSED" }] });
    expect(m.status).toBe(200);
    expect(m.body.data.summary).toMatchObject({ present: 1, late: 1, excused: 1, notJoined: 0 });

    const end = await request(app).post(`${API}/${lcId}/end`).set(auth(sc.mathTeacher)).send({});
    expect(end.status).toBe(200);
    expect(end.body.data.status).toBe("ENDED");
    expect((await request(app).post(`${API}/${lcId}/join`).set(auth(sc.s1)).send({})).body.error.code).toBe("LIVE_CLASS_ENDED");
    // recording link after the class: students notified
    notifyLog.length = 0;
    const rec = await request(app).patch(`${API}/${lcId}`).set(auth(sc.mathTeacher)).send({ recordingUrl: "https://drive.google.com/file/d/abc/view" });
    expect(rec.status).toBe(200);
    expect(rec.body.data.recordingUrl).toBe("https://drive.google.com/file/d/abc/view");
    expect(notifyLog.some((n) => n.title.startsWith("Recording available"))).toBe(true);
    // the student sees own attendance in the past list
    const past = await request(app).get(API).query({ when: "past" }).set(auth(sc.s1));
    expect(past.body.data.find((x: any) => x.id === lcId).myAttendance[0].status).toBe("PRESENT");
  });
});

describe("reminders cron + overview", () => {
  it("sends one reminder ~10 minutes before (to students, parents and teacher), never twice", async () => {
    const lc = await prisma.liveClass.create({
      data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Soon", startAt: new Date(Date.now() + 8 * MIN), endAt: new Date(Date.now() + 50 * MIN), roomName: `AcadivoSoonRoom${sc.code}` },
    });
    notifyLog.length = 0;
    const r1 = await sendLiveClassReminders();
    expect(r1.reminded).toBeGreaterThanOrEqual(1);
    const n = notifyLog.filter((x) => x.data?.liveClassId === lc.id);
    expect(n).toHaveLength(1);
    expect(n[0].userIds).toEqual(expect.arrayContaining([sc.s1.id, sc.parent1.id, sc.mathTeacher.id]));
    notifyLog.length = 0;
    await sendLiveClassReminders();
    expect(notifyLog.filter((x) => x.data?.liveClassId === lc.id)).toHaveLength(0);
  });

  it("closes classes that ended over an hour ago", async () => {
    const lc = await prisma.liveClass.create({
      data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "Old", startAt: new Date(Date.now() - 5 * 3600000), endAt: new Date(Date.now() - 4 * 3600000), status: "LIVE", roomName: `AcadivoOldRoom${sc.code}` },
    });
    await sendLiveClassReminders();
    expect((await prisma.liveClass.findUniqueOrThrow({ where: { id: lc.id } })).status).toBe("ENDED");
  });

  it("principal overview: totals, per-teacher rows, upcoming; teachers/students refused", async () => {
    const res = await request(app).get(`${API}/overview`).set(auth(sc.principal));
    expect(res.status).toBe(200);
    expect(res.body.data.totals.total).toBeGreaterThanOrEqual(5);
    expect(res.body.data.totals.held).toBeGreaterThanOrEqual(1);
    expect(res.body.data.teachers.some((t: any) => t.teacherId === sc.mathTeacher.id)).toBe(true);
    expect(Array.isArray(res.body.data.upcoming)).toBe(true);
    expect((await request(app).get(`${API}/overview`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).get(`${API}/overview`).set(auth(sc.admin))).status).toBe(200);
  });
});
