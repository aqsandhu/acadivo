/**
 * Alumni network: switching a student to the ALUMNI role (same login), opt-in directory
 * privacy, institution posts with comments + RSVP, moderated job board, mentorship with
 * school approval, and the limits of the ALUMNI role.
 */
import { app, request, prisma, loginAs, loginViaApi, createTenant, createClassWithSection, tokenFor, bearer, Session } from "../helpers";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { schoolDayBounds } from "../../src/modules/academic-common/dates";

const A = "/api/v1/alumni";
const eventsFor = (userId: string, event: string) => notifyLog.filter((n) => n.userIds.includes(userId) && (n.data as { event?: string } | undefined)?.event === event);

interface School {
  tenantId: string;
  code: string;
  principal: Session;
  admin: Session;
  teacher: Session;
  students: Session[];
  parents: Session[];
}

async function makeSchool(): Promise<School> {
  const tenant = await createTenant();
  const { class: cls, section } = await createClassWithSection(tenant.id, { className: "Class 10" });
  const principal = await loginAs("PRINCIPAL", { tenant });
  const admin = await loginAs("ADMIN", { tenant });
  const teacher = await loginAs("TEACHER", { tenant });
  const students: Session[] = [];
  const parents: Session[] = [];
  for (const firstName of ["Ayesha", "Bilal", "Hira", "Usman"]) {
    const s = await loginAs("STUDENT", { tenant, classId: cls.id, sectionId: section.id, firstName, lastName: "Malik" });
    students.push(s);
    parents.push(await loginAs("PARENT", { tenant, childId: s.user.id }));
  }
  return { tenantId: tenant.id, code: tenant.code, principal, admin, teacher, students, parents };
}

/** The same account after the role switch (new token: the old sessions were revoked). */
async function asAlumnus(s: Session): Promise<Session> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } });
  const token = tokenFor(user);
  return { ...s, token, auth: bearer(token), user: { ...s.user, ...user } };
}

describe("alumni — a student becomes an alumnus", () => {
  let S: School;
  beforeAll(async () => {
    S = await makeSchool();
    notifyLog.length = 0;
  });

  it("the office switches students: role ALUMNI, ALM- ID with the same number, sessions ended", async () => {
    const [ayesha, bilal] = S.students;
    const refresh = await loginViaApi(ayesha.user.uniqueId);
    expect(refresh.res.body.data.user.role).toBe("STUDENT");
    const res = await request(app).post(`${A}/graduate`).set(S.admin.auth).send({ studentIds: [ayesha.user.id, bilal.user.id, "00000000-0000-4000-8000-000000000001", S.teacher.user.id], batchYear: 2026 });
    expect(res.status).toBe(200);
    expect(res.body.data.converted).toEqual([
      { id: ayesha.user.id, uniqueId: ayesha.user.uniqueId.replace(/^STD-/, "ALM-"), formerStudentId: ayesha.user.uniqueId },
      { id: bilal.user.id, uniqueId: bilal.user.uniqueId.replace(/^STD-/, "ALM-"), formerStudentId: bilal.user.uniqueId },
    ]);
    expect(res.body.data.skipped.map((s: { reason: string }) => s.reason)).toEqual(["NOT_FOUND", "NOT_FOUND"]);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: ayesha.user.id }, include: { student: true } });
    expect(row).toMatchObject({ role: "ALUMNI", uniqueId: ayesha.user.uniqueId.replace(/^STD-/, "ALM-") });
    expect(row.student?.status).toBe("GRADUATED");
    expect(await prisma.refreshToken.count({ where: { userId: ayesha.user.id, revokedAt: null } })).toBe(0);
    expect(eventsFor(ayesha.user.id, "welcome")).toHaveLength(1);
    // again → skipped
    const again = await request(app).post(`${A}/graduate`).set(S.principal.auth).send({ studentIds: [ayesha.user.id], batchYear: 2026 });
    expect(again.body.data).toEqual({ converted: [], skipped: [{ studentId: ayesha.user.id, reason: "ALREADY_ALUMNI" }] });
  });

  it("keeps the login: the old STD- ID and the new ALM- ID both sign in, as an alumnus", async () => {
    const ayesha = S.students[0];
    const oldId = await loginViaApi(ayesha.user.uniqueId);
    expect(oldId.res.status).toBe(200);
    expect(oldId.res.body.data.user).toMatchObject({ id: ayesha.user.id, role: "ALUMNI", uniqueId: ayesha.user.uniqueId.replace(/^STD-/, "ALM-") });
    const newId = await loginViaApi(ayesha.user.uniqueId.replace(/^STD-/, "ALM-"));
    expect(newId.res.status).toBe(200);
    // a still-enrolled student's ID is not affected by the fallback
    expect((await loginViaApi(S.students[2].user.uniqueId)).res.body.data.user.role).toBe("STUDENT");
  });

  it("student-only access ends at once — even with the token issued before the switch", async () => {
    const old = S.students[0]; // token signed while a STUDENT
    for (const url of ["/api/v1/student/dashboard", "/api/v1/homework", "/api/v1/attendance", "/api/v1/marks", "/api/v1/qa/questions", "/api/v1/fee/records", "/api/v1/communication/conversations", "/api/v1/timetable", "/api/v1/transport/my", "/api/v1/school-admin/students"]) {
      const res = await request(app).get(url).set(old.auth);
      expect([url, res.status]).toEqual([url, 403]);
    }
    expect((await request(app).post("/api/v1/upload").set(old.auth)).status).toBe(403);
    expect((await request(app).get("/api/v1/auth/me").set(old.auth)).status).toBe(200);
    expect((await request(app).get(`${A}/me`).set(old.auth)).status).toBe(200);
  });

  it("the office lists members; a mistaken switch can be undone", async () => {
    const members = await request(app).get(`${A}/members?batch=2026`).set(S.admin.auth);
    expect(members.status).toBe(200);
    expect(members.body.meta.total).toBe(2);
    expect(members.body.data[0]).toMatchObject({ batchYear: 2026, lastClassName: "Class 10", reason: "GRADUATED" });
    const bilal = S.students[1];
    const undo = await request(app).post(`${A}/members/${bilal.user.id}/revert`).set(S.principal.auth);
    expect(undo.status).toBe(200);
    expect(undo.body.data).toEqual({ id: bilal.user.id, uniqueId: bilal.user.uniqueId, role: "STUDENT" });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: bilal.user.id }, include: { student: true } });
    expect([row.role, row.uniqueId, row.student?.status]).toEqual(["STUDENT", bilal.user.uniqueId, "ACTIVE"]);
    expect(await prisma.alumniProfile.count({ where: { userId: bilal.user.id } })).toBe(0);
    expect((await request(app).post(`${A}/members/${S.students[2].user.id}/revert`).set(S.principal.auth)).status).toBe(404);
  });

  it("only the office may switch or list members", async () => {
    for (const who of [S.teacher, S.students[2], S.parents[2], await asAlumnus(S.students[0])]) {
      expect((await request(app).post(`${A}/graduate`).set(who.auth).send({ studentIds: [S.students[3].user.id], batchYear: 2026 })).status).toBe(403);
      expect((await request(app).get(`${A}/members`).set(who.auth)).status).toBe(403);
    }
  });
});

describe("alumni — directory privacy is opt-in", () => {
  let S: School;
  let ayesha: Session;
  let bilal: Session;
  let hira: Session;
  beforeAll(async () => {
    S = await makeSchool();
    await request(app).post(`${A}/graduate`).set(S.admin.auth).send({ studentIds: [S.students[0].user.id, S.students[1].user.id], batchYear: 2024, sendSms: false });
    await request(app).post(`${A}/graduate`).set(S.admin.auth).send({ studentIds: [S.students[2].user.id], batchYear: 2025, reason: "LEFT", sendSms: false });
    [ayesha, bilal, hira] = await Promise.all(S.students.slice(0, 3).map(asAlumnus));
  });

  it("nobody is listed until they switch the directory on", async () => {
    const me = await request(app).get(`${A}/me`).set(ayesha.auth);
    expect(me.body.data.privacy).toEqual({ showInDirectory: false, showCity: false, showOccupation: false, showOrganization: false, showUniversity: false, showLinkedin: false });
    const dir = await request(app).get(`${A}/directory`).set(bilal.auth);
    expect(dir.status).toBe(200);
    expect(dir.body.data).toEqual([]);
    expect((await request(app).get(`${A}/batches`).set(bilal.auth)).body.data).toEqual([]);
    expect((await request(app).get(`${A}/batches`).set(S.admin.auth)).body.data).toEqual([{ batchYear: 2025, count: 1 }, { batchYear: 2024, count: 2 }]);
  });

  it("validates the profile: LinkedIn must be an https linkedin.com link", async () => {
    for (const linkedinUrl of ["http://www.linkedin.com/in/ayesha", "javascript:alert(1)", "https://evil.example/in/ayesha", "https://linkedin.com.evil.example/in/a", "https://user:pw@www.linkedin.com/in/a"]) {
      const res = await request(app).put(`${A}/me`).set(ayesha.auth).send({ linkedinUrl });
      expect([linkedinUrl, res.status]).toEqual([linkedinUrl, 400]);
    }
    const ok = await request(app).put(`${A}/me`).set(ayesha.auth).send({ linkedinUrl: "https://www.linkedin.com/in/ayesha-malik", currentCity: "Karachi", occupation: "Software Engineer", organization: "Systems Ltd", university: "LUMS", showInDirectory: true, showCity: true });
    expect(ok.status).toBe(200);
    expect(ok.body.data.preview).toMatchObject({ name: "Ayesha Malik", batchYear: 2024, currentCity: "Karachi", occupation: null, organization: null, university: null, linkedinUrl: null });
  });

  it("shows only what the alumnus allowed — never phone, e-mail, ID or address", async () => {
    const dir = await request(app).get(`${A}/directory`).set(bilal.auth);
    expect(dir.body.data).toHaveLength(1);
    expect(dir.body.data[0]).toEqual({ id: ayesha.user.id, name: "Ayesha Malik", avatar: null, batchYear: 2024, currentCity: "Karachi", occupation: null, organization: null, university: null, linkedinUrl: null, mentorshipOptIn: false, mentorshipTopics: null });
    const text = JSON.stringify(dir.body);
    for (const secret of [ayesha.user.phone, ayesha.user.email as string, ayesha.user.uniqueId, "Systems Ltd", "linkedin.com"]) expect(text).not.toContain(secret);
  });

  it("filters match visible fields only", async () => {
    const q = (qs: string, who = bilal) => request(app).get(`${A}/directory?${qs}`).set(who.auth).then((r) => r.body.data.length);
    expect(await q("city=karachi")).toBe(1);
    expect(await q("city=Lahore")).toBe(0);
    expect(await q("profession=engineer")).toBe(0); // occupation is hidden → not searchable
    await request(app).put(`${A}/me`).set(ayesha.auth).send({ showOccupation: true });
    expect(await q("profession=engineer")).toBe(1);
    expect(await q("batch=2024")).toBe(1);
    expect(await q("batch=2025")).toBe(0);
    expect(await q("q=ayesh")).toBe(1);
    expect(await q("q=bilal")).toBe(0); // Bilal did not opt in
    expect(await q("batch=2024", S.admin)).toBe(1);
    await request(app).put(`${A}/me`).set(hira.auth).send({ showInDirectory: true });
    expect((await request(app).get(`${A}/batches`).set(bilal.auth)).body.data).toEqual([{ batchYear: 2025, count: 1 }, { batchYear: 2024, count: 1 }]);
  });

  it("the directory is for alumni and the office; a deactivated alumnus disappears", async () => {
    for (const who of [S.teacher, S.students[3], S.parents[0]]) expect((await request(app).get(`${A}/directory`).set(who.auth)).status).toBe(403);
    await prisma.user.update({ where: { id: hira.user.id }, data: { isActive: false } });
    const dir = await request(app).get(`${A}/directory`).set(bilal.auth);
    expect(dir.body.data.map((d: { id: string }) => d.id)).toEqual([ayesha.user.id]);
  });

  it("another school's alumni and office see nothing of this school", async () => {
    const other = await makeSchool();
    await request(app).post(`${A}/graduate`).set(other.admin.auth).send({ studentIds: [other.students[0].user.id], batchYear: 2024, sendSms: false });
    const outsider = await asAlumnus(other.students[0]);
    expect((await request(app).get(`${A}/directory`).set(outsider.auth)).body.data).toEqual([]);
    expect((await request(app).get(`${A}/members`).set(other.admin.auth)).body.meta.total).toBe(1);
    expect((await request(app).get(`${A}/members?tenantId=${S.tenantId}`).set(other.admin.auth)).status).toBe(403);
    const steal = await request(app).post(`${A}/graduate`).set(other.admin.auth).send({ studentIds: [S.students[3].user.id], batchYear: 2024 });
    expect(steal.body.data).toEqual({ converted: [], skipped: [{ studentId: S.students[3].user.id, reason: "NOT_FOUND" }] });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: S.students[3].user.id } })).role).toBe("STUDENT");
    expect((await request(app).post(`${A}/members/${ayesha.user.id}/revert`).set(other.admin.auth)).status).toBe(404);
  });
});

describe("alumni — posts, job board and mentorship", () => {
  let S: School;
  let other: School;
  let ayesha: Session;
  let bilal: Session;
  let student: Session;
  let eventId: string;
  let jobId: string;
  beforeAll(async () => {
    S = await makeSchool();
    other = await makeSchool();
    await request(app).post(`${A}/graduate`).set(S.admin.auth).send({ studentIds: [S.students[0].user.id, S.students[1].user.id], batchYear: 2023, sendSms: false });
    [ayesha, bilal] = await Promise.all(S.students.slice(0, 2).map(asAlumnus));
    student = S.students[2];
    notifyLog.length = 0;
  });

  it("the institution posts an event; alumni are told, comment and RSVP", async () => {
    const noDate = await request(app).post(`${A}/posts`).set(S.admin.auth).send({ kind: "EVENT", title: "Reunion 2027", content: "Annual dinner" });
    expect(noDate.status).toBe(400);
    const res = await request(app).post(`${A}/posts`).set(S.admin.auth).send({ kind: "EVENT", title: "Reunion 2027", content: "Annual dinner at the school lawn.", eventAt: new Date(Date.now() + 60 * 86400000).toISOString(), location: "Main campus" });
    // A new event dated in the past is a typing slip (fault V17): refused.
    expect((await request(app).post(`${A}/posts`).set(S.admin.auth).send({ kind: "EVENT", title: "Old reunion", content: "Long gone", eventAt: "2020-01-01T10:00:00.000Z" })).status).toBe(400);
    const yesterday = await request(app).post(`${A}/posts`).set(S.admin.auth).send({ kind: "EVENT", title: "Yesterday", content: "Over", eventAt: new Date(schoolDayBounds().start.getTime() - 60000).toISOString() });
    expect(yesterday.status).toBe(400);
    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("APPROVED");
    expect(res.body.data.eventOver).toBe(false);
    eventId = res.body.data.id;
    // An event whose day has passed asks nobody "will you come?".
    const past = await prisma.alumniPost.create({ data: { tenantId: S.tenantId, authorId: S.admin.user.id, kind: "EVENT", title: "Last year", body: "Over", status: "APPROVED", eventAt: new Date(Date.now() - 3 * 86400000) } });
    expect((await request(app).get(`${A}/posts/${past.id}`).set(ayesha.auth)).body.data.eventOver).toBe(true);
    const late = await request(app).post(`${A}/posts/${past.id}/rsvp`).set(ayesha.auth).send({ status: "GOING" });
    expect(late.body.error.code).toBe("EVENT_OVER");
    await prisma.alumniPost.delete({ where: { id: past.id } });
    expect(eventsFor(ayesha.user.id, "post")).toHaveLength(1);
    expect(eventsFor(student.user.id, "post")).toHaveLength(0);

    const comment = await request(app).post(`${A}/posts/${eventId}/comments`).set(ayesha.auth).send({ content: "Count me in!" });
    expect(comment.status).toBe(201);
    const going = await request(app).post(`${A}/posts/${eventId}/rsvp`).set(ayesha.auth).send({ status: "GOING" });
    expect(going.body.data).toEqual({ postId: eventId, myRsvp: "GOING", goingCount: 1 });
    await request(app).post(`${A}/posts/${eventId}/rsvp`).set(bilal.auth).send({ status: "MAYBE" });
    await request(app).post(`${A}/posts/${eventId}/rsvp`).set(ayesha.auth).send({ status: "GOING" }); // idempotent
    const view = await request(app).get(`${A}/posts/${eventId}`).set(bilal.auth);
    expect(view.body.data).toMatchObject({ goingCount: 1, myRsvp: "MAYBE", commentCount: 1 });
    expect(view.body.data.comments[0]).toMatchObject({ content: "Count me in!", isMine: false, author: { name: "Ayesha Malik", role: "ALUMNI" } });
    const rsvps = await request(app).get(`${A}/posts/${eventId}/rsvps`).set(S.principal.auth);
    expect(rsvps.body.data.counts).toEqual({ going: 1, maybe: 1, notGoing: 0 });
    expect((await request(app).get(`${A}/posts/${eventId}/rsvps`).set(ayesha.auth)).status).toBe(403);
    // only the author or the office removes a comment
    expect((await request(app).delete(`${A}/comments/${comment.body.data.id}`).set(bilal.auth)).status).toBe(403);
    expect((await request(app).delete(`${A}/comments/${comment.body.data.id}`).set(ayesha.auth)).status).toBe(200);
  });

  it("alumni cannot post events; their job posts wait for the school's approval", async () => {
    const event = await request(app).post(`${A}/posts`).set(ayesha.auth).send({ kind: "EVENT", title: "My own party", content: "Come over", eventAt: new Date(Date.now() + 30 * 86400000).toISOString() });
    expect(event.status).toBe(403);
    expect(event.body.error.code).toBe("KIND_NOT_ALLOWED");
    const badLink = await request(app).post(`${A}/posts`).set(ayesha.auth).send({ kind: "JOB", title: "Junior developer", content: "Apply", applyUrl: "http://insecure.example/jobs" });
    expect(badLink.status).toBe(400);
    const job = await request(app).post(`${A}/posts`).set(ayesha.auth).send({ kind: "INTERNSHIP", title: "Summer internship", content: "Six weeks, paid.", company: "Systems Ltd", applyUrl: "https://careers.example.pk/intern" });
    expect(job.status).toBe(201);
    expect(job.body.data.status).toBe("PENDING");
    jobId = job.body.data.id;
    expect(eventsFor(S.admin.user.id, "post_pending")).toHaveLength(1);
    // invisible to everyone but the author and the office
    expect((await request(app).get(`${A}/posts/${jobId}`).set(bilal.auth)).status).toBe(404);
    expect((await request(app).get(`${A}/posts/${jobId}`).set(student.auth)).status).toBe(404);
    expect((await request(app).get(`${A}/posts?kind=INTERNSHIP`).set(bilal.auth)).body.data).toEqual([]);
    expect((await request(app).get(`${A}/posts?mine=true`).set(ayesha.auth)).body.data.map((p: { id: string }) => p.id)).toEqual([jobId]);
    expect((await request(app).get(`${A}/posts?status=PENDING`).set(S.admin.auth)).body.data.map((p: { id: string }) => p.id)).toEqual([jobId]);
    expect((await request(app).post(`${A}/posts/${jobId}/comments`).set(ayesha.auth).send({ content: "hello" })).status).toBe(409);
    expect((await request(app).post(`${A}/posts/${jobId}/moderate`).set(ayesha.auth).send({ decision: "APPROVED" })).status).toBe(403);
  });

  it("after approval the job board is open to alumni and current students (read-only)", async () => {
    const ok = await request(app).post(`${A}/posts/${jobId}/moderate`).set(S.admin.auth).send({ decision: "APPROVED" });
    expect(ok.status).toBe(200);
    expect(eventsFor(ayesha.user.id, "post_moderated")).toHaveLength(1);
    const board = await request(app).get(`${A}/posts`).set(student.auth);
    expect(board.body.data.map((p: { id: string }) => p.id)).toEqual([jobId]); // students never see events / news
    expect((await request(app).get(`${A}/posts/${eventId}`).set(student.auth)).status).toBe(404);
    expect((await request(app).post(`${A}/posts/${jobId}/comments`).set(student.auth).send({ content: "hi" })).status).toBe(403);
    expect((await request(app).post(`${A}/posts/${jobId}/rsvp`).set(bilal.auth).send({ status: "GOING" })).status).toBe(400);
    // an edit by the author goes back to review
    const edit = await request(app).put(`${A}/posts/${jobId}`).set(ayesha.auth).send({ title: "Summer internship (remote)" });
    expect(edit.body.data.status).toBe("PENDING");
    expect((await request(app).get(`${A}/posts`).set(student.auth)).body.data).toEqual([]);
    expect((await request(app).put(`${A}/posts/${jobId}`).set(bilal.auth).send({ title: "Hijacked" })).status).toBe(403);
    const rejected = await request(app).post(`${A}/posts/${jobId}/moderate`).set(S.principal.auth).send({ decision: "REJECTED", note: "Please add the stipend" });
    expect(rejected.body.data.status).toBe("REJECTED");
    expect((await request(app).get(`${A}/posts/${jobId}`).set(ayesha.auth)).body.data.moderationNote).toBe("Please add the stipend");
    expect((await request(app).delete(`${A}/posts/${jobId}`).set(ayesha.auth)).status).toBe(200);
    expect((await request(app).get(`${A}/posts/${jobId}`).set(S.admin.auth)).status).toBe(404);
  });

  it("posts never cross schools", async () => {
    await request(app).post(`${A}/graduate`).set(other.admin.auth).send({ studentIds: [other.students[0].user.id], batchYear: 2023, sendSms: false });
    const outsider = await asAlumnus(other.students[0]);
    for (const who of [outsider, other.admin, other.students[1]]) {
      expect((await request(app).get(`${A}/posts/${eventId}`).set(who.auth)).status).toBe(404);
      expect((await request(app).get(`${A}/posts`).set(who.auth)).body.data).toEqual([]);
    }
    expect((await request(app).post(`${A}/posts/${eventId}/rsvp`).set(outsider.auth).send({ status: "GOING" })).status).toBe(404);
    expect((await request(app).post(`${A}/posts/${eventId}/comments`).set(outsider.auth).send({ content: "x" })).status).toBe(404);
    expect((await request(app).delete(`${A}/posts/${eventId}`).set(other.admin.auth)).status).toBe(404);
    expect((await request(app).put(`${A}/posts/${eventId}`).set(other.admin.auth).send({ title: "Hacked" })).status).toBe(404);
  });

  it("mentorship: opt-in mentor → student request → school approval → mentor's answer", async () => {
    notifyLog.length = 0;
    expect((await request(app).get(`${A}/mentors`).set(student.auth)).body.data).toEqual([]);
    const notOffering = await request(app).post(`${A}/mentorship/requests`).set(student.auth).send({ mentorId: ayesha.user.id, topic: "Computer science", message: "Could you guide me on admissions?" });
    expect(notOffering.status).toBe(404);
    await request(app).put(`${A}/me`).set(ayesha.auth).send({ mentorshipOptIn: true, mentorshipTopics: "Computer science, LUMS admissions" });
    const mentors = await request(app).get(`${A}/mentors`).set(student.auth);
    expect(mentors.body.data).toHaveLength(1);
    expect(mentors.body.data[0]).toMatchObject({ id: ayesha.user.id, mentorshipTopics: "Computer science, LUMS admissions", currentCity: null });

    const req = await request(app).post(`${A}/mentorship/requests`).set(student.auth).send({ mentorId: ayesha.user.id, topic: "Computer science", message: "Could you guide me on admissions?" });
    expect(req.status).toBe(201);
    expect(req.body.data.status).toBe("PENDING_ADMIN");
    const id = req.body.data.id;
    expect((await request(app).post(`${A}/mentorship/requests`).set(student.auth).send({ mentorId: ayesha.user.id, topic: "Again please", message: "A second request to the same mentor" })).status).toBe(409);
    expect(eventsFor(S.principal.user.id, "mentorship_pending")).toHaveLength(1);
    // the mentor hears nothing until the school approves
    expect((await request(app).get(`${A}/mentorship/requests`).set(ayesha.auth)).body.data).toEqual([]);
    expect((await request(app).post(`${A}/mentorship/requests/${id}/respond`).set(ayesha.auth).send({ accept: true })).status).toBe(409);
    expect((await request(app).post(`${A}/mentorship/requests/${id}/decide`).set(S.teacher.auth).send({ decision: "APPROVE" })).status).toBe(403);

    const approve = await request(app).post(`${A}/mentorship/requests/${id}/decide`).set(S.admin.auth).send({ decision: "APPROVE" });
    expect(approve.body.data.status).toBe("PENDING_MENTOR");
    expect((await request(app).post(`${A}/mentorship/requests/${id}/decide`).set(S.admin.auth).send({ decision: "REJECT" })).status).toBe(409);
    expect(eventsFor(ayesha.user.id, "mentorship_request")).toHaveLength(1);
    const inbox = await request(app).get(`${A}/mentorship/requests`).set(ayesha.auth);
    expect(inbox.body.data).toHaveLength(1);
    expect(inbox.body.data[0].student).toEqual({ id: student.user.id, name: "Hira Malik", className: "Class 10" });
    // not addressed to Bilal
    expect((await request(app).get(`${A}/mentorship/requests`).set(bilal.auth)).body.data).toEqual([]);
    expect((await request(app).post(`${A}/mentorship/requests/${id}/respond`).set(bilal.auth).send({ accept: true })).status).toBe(403);

    // Accepting with no reply left the student with nothing to go on (fault V18): a reply is required.
    const silent = await request(app).post(`${A}/mentorship/requests/${id}/respond`).set(ayesha.auth).send({ accept: true });
    expect(silent.status).toBe(400);
    expect(silent.body.error.code).toBe("REPLY_REQUIRED");
    const accept = await request(app).post(`${A}/mentorship/requests/${id}/respond`).set(ayesha.auth).send({ accept: true, reply: "Happy to help — email me at ayesha@example.pk" });
    expect(accept.body.data.status).toBe("ACCEPTED");
    expect(eventsFor(student.user.id, "mentorship_accepted")).toHaveLength(1);
    expect(eventsFor(S.parents[2].user.id, "mentorship_accepted_parent")).toHaveLength(1);
    const mine = await request(app).get(`${A}/mentorship/requests`).set(student.auth);
    expect(mine.body.data[0]).toMatchObject({ status: "ACCEPTED", mentorReply: "Happy to help — email me at ayesha@example.pk" });
    expect((await request(app).post(`${A}/mentorship/requests/${id}/cancel`).set(student.auth)).status).toBe(409);
  });

  it("mentorship requests stay with their student, mentor and school", async () => {
    const usman = S.students[3];
    const req = await request(app).post(`${A}/mentorship/requests`).set(usman.auth).send({ mentorId: ayesha.user.id, topic: "Medical college", message: "How did you prepare for the entry test?" });
    const id = req.body.data.id;
    expect((await request(app).get(`${A}/mentorship/requests`).set(student.auth)).body.data.map((r: { id: string }) => r.id)).not.toContain(id);
    expect((await request(app).post(`${A}/mentorship/requests/${id}/cancel`).set(student.auth)).status).toBe(403);
    expect((await request(app).post(`${A}/mentorship/requests/${id}/decide`).set(other.admin.auth).send({ decision: "APPROVE" })).status).toBe(404);
    expect((await request(app).get(`${A}/mentorship/requests`).set(other.admin.auth)).body.data).toEqual([]);
    const outsiderStudent = other.students[1];
    expect((await request(app).post(`${A}/mentorship/requests`).set(outsiderStudent.auth).send({ mentorId: ayesha.user.id, topic: "Cross school", message: "I am from another school entirely" })).status).toBe(404);
    const reject = await request(app).post(`${A}/mentorship/requests/${id}/decide`).set(S.principal.auth).send({ decision: "REJECT", note: "Ask your class teacher first" });
    expect(reject.body.data.status).toBe("REJECTED");
    expect((await request(app).get(`${A}/mentorship/requests?status=REJECTED`).set(usman.auth)).body.data[0].adminNote).toBe("Ask your class teacher first");
    expect((await request(app).get(`${A}/mentorship/requests`).set(ayesha.auth)).body.data.map((r: { id: string }) => r.id)).not.toContain(id);
  });
});
