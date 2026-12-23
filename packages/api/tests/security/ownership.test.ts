/**
 * Intra-tenant ownership (OWASP API1 BOLA / API3 property-level, inside one school).
 *
 * One school. s1 is in class 5-A; parent1 is s1's parent; classTeacher runs 5-A; mathTeacher
 * teaches Maths in 5-A; otherTeacher teaches nothing; s2 sits in the same class (parent2);
 * s3 is in 5-B (parent3). s1's private data is tagged with category markers:
 *
 *   PRIVMSG     private conversation parent1 ↔ classTeacher
 *   PRIVQ       private (unshared) question s1 → mathTeacher
 *   PRIVFEE     fee records, payments, discounts, installments
 *   PRIVACAD    homework submission, marks/result/attendance remarks
 *   PRIVREPORT  progress-report request parent1 → classTeacher (PRIVNOTE = the parent's note in it)
 *   PRIVNOTIF   s1's notification inbox
 *   PRIVDRAFT   an unpublished (draft) result of s1
 *
 * Part 1 sweeps EVERY GET route of the API for each actor (plain, with s1 as filter, and with
 * s1's object ids in the path) and fails if a marker the actor has no right to shows up.
 * Part 2 fires the write requests each actor must not be able to make and proves nothing changed.
 */
import { app, request, getApp } from "../helpers";
import { listRoutes, RouteInfo, routeKey } from "./routes";
import { resolve } from "./resolve";
import { seedSchool, SeededSchool, prisma, FUser } from "./fixtures";

const API = "/api/v1";
const ALL = ["PRIVMSG", "PRIVQ", "PRIVFEE", "PRIVACAD", "PRIVREPORT", "PRIVNOTE", "PRIVNOTIF", "PRIVDRAFT"];

describe("intra-tenant ownership — only the right people see a child's data", () => {
  let S: SeededSchool;
  let routes: RouteInfo[];
  const get = (u: FUser, url: string) => request(app).get(url).set({ Authorization: `Bearer ${u.token}` });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const send = (u: FUser, method: string, url: string, body?: unknown) => (request(app) as any)[method](`${API}${url}`).set({ Authorization: `Bearer ${u.token}` }).send(body as object);

  beforeAll(async () => {
    S = await seedSchool();
    const { ids, tenantId } = S;
    await prisma.message.updateMany({ where: { tenantId }, data: { content: "PRIVMSG text" } });
    await prisma.conversation.updateMany({ where: { tenantId }, data: { lastMessagePreview: "PRIVMSG preview" } });
    await prisma.question.updateMany({ where: { tenantId }, data: { content: "PRIVQ question", answer: "PRIVQ answer", title: "PRIVQ title" } });
    await prisma.feeRecord.updateMany({ where: { tenantId, studentId: S.s1.id }, data: { remarks: "PRIVFEE record", discountReason: "PRIVFEE reason" } });
    await prisma.feePayment.updateMany({ where: { tenantId }, data: { remarks: "PRIVFEE payment" } });
    await prisma.feeDiscount.updateMany({ where: { tenantId }, data: { reason: "PRIVFEE discount" } });
    await prisma.installment.updateMany({ where: { tenantId }, data: { remarks: "PRIVFEE installment" } });
    await prisma.homeworkSubmission.updateMany({ where: { tenantId }, data: { submissionText: "PRIVACAD submission", feedback: "PRIVACAD feedback" } });
    await prisma.mark.updateMany({ where: { tenantId, studentId: S.s1.id }, data: { remarks: "PRIVACAD mark" } });
    await prisma.attendance.updateMany({ where: { tenantId, studentId: S.s1.id }, data: { remarks: "PRIVACAD attendance" } });
    await prisma.result.update({ where: { id: ids.result }, data: { teacherRemarks: "PRIVACAD result" } });
    await prisma.result.update({ where: { id: ids.draftResult }, data: { teacherRemarks: "PRIVDRAFT remarks", principalRemarks: "PRIVDRAFT" } });
    await prisma.reportRequest.updateMany({ where: { tenantId }, data: { teacherRemarks: "PRIVREPORT remarks", parentNote: "PRIVREPORT PRIVNOTE note" } });
    // a real, completed report with a stored PDF (parent asks → class teacher completes)
    await prisma.reportRequest.update({ where: { id: ids.pendingReport }, data: { status: "REJECTED" } }); // one open request per teacher/child
    const asked = await send(S.parent1, "post", "/report/requests", { studentId: ids.student, teacherId: ids.teacher, reportType: "BEHAVIOR", note: "PRIVREPORT PRIVNOTE please" });
    expect(asked.status).toBe(201);
    const done = await send(S.classTeacher, "post", `/report/requests/${asked.body.data.id}/complete`, { behaviourRating: 4, remarks: "PRIVREPORT completed remarks" });
    expect(done.status).toBeLessThan(300);
    ids.reportRequest = asked.body.data.id;
    await prisma.reportRequest.update({ where: { id: ids.pendingReport }, data: { status: "PENDING" } });
    await prisma.notification.updateMany({ where: { tenantId, userId: S.s1.id }, data: { title: "PRIVNOTIF", body: "PRIVNOTIF body" } });
    routes = listRoutes(getApp()).filter((r) => r.path.startsWith(API) && r.method === "GET" && !/\/(super-admin|advertisement|health|metrics|import|auth\/sessions)/.test(r.path));
  }, 120000);

  it("no GET route shows a marker to someone who has no right to it", async () => {
    const { ids } = S;
    // actor → markers that must never appear in any response they receive
    const audience: Array<[string, FUser, string[]]> = [
      ["classmate s2", S.s2, ALL],
      ["student of another section s3", S.s3, ALL],
      ["another family's parent (parent2)", S.parent2, ALL],
      ["parent of another section (parent3)", S.parent3, ALL],
      ["unassigned teacher", S.otherTeacher, ALL],
      ["subject teacher (not party to the chat / report)", S.mathTeacher, ["PRIVMSG", "PRIVFEE", "PRIVREPORT", "PRIVNOTIF"]],
      ["class teacher", S.classTeacher, ["PRIVFEE", "PRIVNOTIF", "PRIVQ"]],
      ["administration", S.admin, ["PRIVMSG", "PRIVNOTIF"]],
      ["principal", S.principal, ["PRIVMSG", "PRIVNOTIF"]],
      ["the student (no drafts, not the parent's chat, not the parent's note to the teacher)", S.s1, ["PRIVDRAFT", "PRIVMSG", "PRIVNOTE"]],
      ["the parent (drafts and the child's own inbox are not visible; own child's questions are, read-only, owner decision 2026-12-23)", S.parent1, ["PRIVDRAFT", "PRIVNOTIF"]],
    ];
    const filter = `studentId=${ids.student}&classId=${ids.class}&sectionId=${ids.section}`;
    const problems: string[] = [];
    let calls = 0;
    for (const r of routes) {
      const urls: string[] = [];
      if (r.path.includes(":")) {
        const params = resolve(r.path, ids);
        if (!params) continue;
        const base = r.path.replace(/:([A-Za-z]+)/g, (_m, n) => params[n] ?? params.id);
        urls.push(base, `${base}?sectionId=${ids.section}&academicYear=2026-2027&term=FIRST`);
        if (/\/result\/:id|results\/:(id|resultId)/.test(r.path)) {
          const draft = { ...params, id: ids.draftResult, resultId: ids.draftResult };
          urls.push(r.path.replace(/:([A-Za-z]+)/g, (_m, n) => draft[n as keyof typeof draft] ?? draft.id));
        }
        if (/\/report\/requests\/:id/.test(r.path)) urls.push(r.path.replace(":id", ids.pendingReport));
        if (/\/fee\/records\/:id/.test(r.path)) urls.push(r.path.replace(":id", ids.paidRecord));
        if (/\/fee\/payments\/:paymentId/.test(r.path)) urls.push(r.path.replace(":paymentId", ids.pendingPayment));
      } else {
        urls.push(r.path, `${r.path}?${filter}`, `${r.path}?studentId=${ids.student}`, `${r.path}?limit=100`, `${r.path}?search=PRIV`, `${r.path}?isPublished=false&studentId=${ids.student}`);
      }
      for (const [label, actor, forbidden] of audience) {
        for (const url of urls) {
          const res = await get(actor, url);
          calls++;
          if (res.status >= 500) problems.push(`${url.replace(API, "").slice(0, 70)} as ${label} → ${res.status}`);
          const text = res.text ?? "";
          // PDFs are compressed: a 200 with a PDF body is itself the leak for object routes.
          const hit = forbidden.find((m) => text.includes(m));
          if (hit) problems.push(`${routeKey(r).replace(API, "")} [${url.split("?")[1]?.slice(0, 24) ?? ""}] as ${label} leaked ${hit}`);
        }
      }
    }
    expect([...new Set(problems)]).toEqual([]);
    expect(calls).toBeGreaterThan(3000);
  }, 900000);

  it("object reads of another child's records are refused outright (403/404), PDFs included", async () => {
    const { ids } = S;
    const s1Objects = [
      `/fee/student/${ids.student}`, `/fee/records/${ids.feeRecord}`, `/fee/records/${ids.feeRecord}/installments`, `/fee/payments/${ids.payment}`,
      `/fee/payments/${ids.payment}/receipt`, `/fee/payments/${ids.payment}/receipt.pdf`, `/result/student/${ids.student}`, `/result/${ids.result}`,
      `/result/${ids.result}/card`, `/result/${ids.result}/card.pdf`, `/report/requests/${ids.reportRequest}`, `/report/requests/${ids.reportRequest}/pdf`,
      `/report/students/${ids.student}/summary`, `/communication/conversations/${ids.conversation}`, `/communication/conversations/${ids.conversation}/messages`,
      `/qa/questions/${ids.question}`, `/homework/student/${ids.student}`, `/attendance/student/${ids.student}`, `/marks/student/${ids.student}`,
      `/timetable/student/${ids.student}`, `/parent/children/${ids.student}`, `/parent/children/${ids.student}/fees`, `/parent/children/${ids.student}/results`,
      `/parent/children/${ids.student}/results/${ids.result}`, `/parent/children/${ids.student}/attendance`, `/parent/children/${ids.student}/marks`,
      `/parent/children/${ids.student}/homework`, `/parent/children/${ids.student}/reports`, `/teacher/students/${ids.student}`, `/student/results/${ids.result}`,
    ];
    const outsiders: Array<[string, FUser]> = [["s2", S.s2], ["s3", S.s3], ["parent2", S.parent2], ["parent3", S.parent3], ["otherTeacher", S.otherTeacher]];
    const problems: string[] = [];
    for (const url of s1Objects) {
      for (const [label, actor] of outsiders) {
        const res = await get(actor, `${API}${url}`);
        if (![403, 404].includes(res.status)) problems.push(`${url} as ${label} → ${res.status}`);
      }
    }
    // draft results: hidden from the student and the parent themselves, on every route
    for (const url of [`/result/${ids.draftResult}`, `/result/${ids.draftResult}/card`, `/result/${ids.draftResult}/card.pdf`, `/student/results/${ids.draftResult}`, `/parent/children/${ids.student}/results/${ids.draftResult}`]) {
      for (const [label, actor] of [["s1", S.s1], ["parent1", S.parent1]] as Array<[string, FUser]>) {
        const res = await get(actor, `${API}${url}`);
        if (![403, 404].includes(res.status)) problems.push(`draft ${url} as ${label} → ${res.status}`);
      }
    }
    // fees are not a teacher's business; private chat is not the subject teacher's or the student's
    for (const url of [`/fee/student/${ids.student}`, `/fee/records/${ids.feeRecord}`, `/fee/payments/${ids.payment}/receipt.pdf`, `/fee/records`, `/fee/payments`]) {
      for (const t of [S.classTeacher, S.mathTeacher]) expect([url, (await get(t, `${API}${url}`)).status]).toEqual([url, 403]);
    }
    for (const actor of [S.mathTeacher, S.s1, S.admin, S.principal]) {
      for (const url of [`/communication/conversations/${ids.conversation}`, `/communication/conversations/${ids.conversation}/messages`]) {
        const res = await get(actor, `${API}${url}`);
        if (![403, 404].includes(res.status)) problems.push(`${url} as ${actor.role} ${actor.firstName} → ${res.status}`);
      }
    }
    // report addressed to the class teacher: the subject teacher has no access
    for (const url of [`/report/requests/${ids.reportRequest}`, `/report/requests/${ids.reportRequest}/pdf`, `/report/requests/${ids.pendingReport}/prefill`]) {
      const res = await get(S.mathTeacher, `${API}${url}`);
      if (![403, 404].includes(res.status)) problems.push(`${url} as mathTeacher → ${res.status}`);
    }
    expect(problems).toEqual([]);
    // sanity: the rightful people DO get in (the suite is not passing because everything is closed)
    expect((await get(S.parent1, `${API}/fee/records/${ids.feeRecord}`)).status).toBe(200);
    expect((await get(S.parent1, `${API}/result/${ids.result}/card.pdf`)).status).toBe(200);
    expect((await get(S.s1, `${API}/result/${ids.result}`)).status).toBe(200);
    expect((await get(S.parent1, `${API}/communication/conversations/${ids.conversation}/messages`)).status).toBe(200);
    expect((await get(S.classTeacher, `${API}/report/requests/${ids.reportRequest}`)).status).toBe(200);
    expect((await get(S.s1, `${API}/qa/questions/${ids.question}`)).status).toBe(200);
    expect((await get(S.mathTeacher, `${API}/qa/questions/${ids.question}`)).status).toBe(200);
    expect((await get(S.principal, `${API}/result/${ids.draftResult}`)).status).toBe(200);
  }, 300000);

  it("writes on someone else's records are refused and change nothing", async () => {
    const { ids } = S;
    const rows = async () =>
      JSON.stringify([
        await prisma.feeRecord.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.feePayment.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.message.findMany({ where: { tenantId: S.tenantId, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.conversationMember.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.question.findMany({ where: { tenantId: S.tenantId, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.notification.findMany({ where: { tenantId: S.tenantId, userId: S.s1.id, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.deviceToken.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" }, select: { id: true, userId: true, token: true } }),
        await prisma.attendance.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.mark.findMany({ where: { tenantId: S.tenantId, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.homework.findMany({ where: { tenantId: S.tenantId, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.homeworkSubmission.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.result.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.reportRequest.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.announcement.findMany({ where: { tenantId: S.tenantId, OR: [{ isDeleted: true }, { isDeleted: false }] }, orderBy: { id: "asc" } }),
        await prisma.attendanceAlert.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
        await prisma.exam.findMany({ where: { tenantId: S.tenantId }, orderBy: { id: "asc" } }),
      ]);
    const before = await rows();
    const day = new Date(Date.now() + 86400000).toISOString();
    const cases: Array<[string, FUser, string, string, unknown?]> = [
      // another family
      ["parent2 pays s1's fee online", S.parent2, "post", `/fee/records/${ids.feeRecord}/pay-online`, { method: "JAZZCASH" }],
      ["parent2 confirms parent1's pending payment", S.parent2, "post", `/fee/online/${ids.pendingPayment}/confirm`, { success: true }],
      ["s2 confirms parent1's pending payment", S.s2, "post", `/fee/online/${ids.pendingPayment}/confirm`, { success: true }],
      ["parent2 requests a report on s1", S.parent2, "post", `/report/requests`, { studentId: ids.student, teacherId: ids.teacher }],
      ["parent2 requests a report on s1 (parent route)", S.parent2, "post", `/parent/children/${ids.student}/report-requests`, { teacherId: ids.teacher }],
      ["parent2 writes into the private chat", S.parent2, "post", `/communication/conversations/${ids.conversation}/messages`, { content: "intruder" }],
      ["parent2 marks the private chat read", S.parent2, "put", `/communication/conversations/${ids.conversation}/read`],
      ["parent2 marks a private message read", S.parent2, "put", `/communication/messages/${ids.message}/read`],
      ["parent2 deletes a private message", S.parent2, "delete", `/communication/messages/${ids.message}`],
      ["receiver deletes the sender's message", S.classTeacher, "delete", `/communication/messages/${ids.message}`],
      ["math teacher writes into the private chat", S.mathTeacher, "post", `/communication/conversations/${ids.conversation}/messages`, { content: "intruder" }],
      ["principal deletes a private message", S.principal, "delete", `/communication/messages/${ids.message}`],
      // classmates
      ["s2 deletes s1's question", S.s2, "delete", `/qa/questions/${ids.question}`],
      ["s2 marks s1's notification read", S.s2, "patch", `/notifications/${ids.notification}/read`],
      ["s2 deletes s1's notification", S.s2, "delete", `/notifications/${ids.notification}`],
      ["s2 unregisters s1's device", S.s2, "delete", `/notifications/device-token`, { token: `tok-${S.marker}` }],
      ["s3 (other section) submits 5-A homework", S.s3, "post", `/homework/${ids.homeworkOpen}/submit`, { submissionText: "not my class" }],
      ["s2 edits s1's profile via student route", S.s2, "put", `/student/profile`, { userId: ids.student, id: ids.student, studentId: ids.student, rollNumber: "HACK", classId: ids.class, role: "ADMIN" }],
      // teachers outside the class
      ["unassigned teacher marks 5-A attendance", S.otherTeacher, "post", `/attendance/mark`, { classId: ids.class, sectionId: ids.section, records: [{ studentId: ids.student, status: "ABSENT" }] }],
      ["unassigned teacher edits attendance", S.otherTeacher, "put", `/attendance/${ids.attendance}`, { status: "ABSENT" }],
      ["unassigned teacher resolves an alert", S.otherTeacher, "put", `/attendance/alerts/${ids.alert}/resolve`],
      ["unassigned teacher sets homework for 5-A", S.otherTeacher, "post", `/homework`, { classId: ids.class, sectionId: ids.section, subjectId: ids.subject, title: "Intruder", description: "x", dueDate: day }],
      ["unassigned teacher edits homework", S.otherTeacher, "put", `/homework/${ids.homework}`, { title: "Intruder" }],
      ["unassigned teacher deletes homework", S.otherTeacher, "delete", `/homework/${ids.homework}`],
      ["class teacher edits the maths teacher's homework", S.classTeacher, "put", `/homework/${ids.homework}`, { title: "Not mine" }],
      ["unassigned teacher grades a submission", S.otherTeacher, "put", `/homework/submissions/${ids.submission}/grade`, { marks: 0 }],
      ["unassigned teacher enters marks", S.otherTeacher, "post", `/marks/bulk`, { examId: ids.exam, sectionId: ids.section, entries: [{ studentId: ids.student, obtainedMarks: 0 }] }],
      ["english teacher enters maths marks", S.classTeacher, "post", `/marks/bulk`, { examId: ids.exam, sectionId: ids.section, entries: [{ studentId: ids.student, obtainedMarks: 0 }] }],
      ["unassigned teacher edits a mark", S.otherTeacher, "put", `/marks/${ids.mark}`, { obtainedMarks: 0 }],
      ["english teacher edits a maths mark", S.classTeacher, "put", `/marks/${ids.mark}`, { obtainedMarks: 0 }],
      ["unassigned teacher deletes a mark", S.otherTeacher, "delete", `/marks/${ids.mark}`],
      ["unassigned teacher writes result remarks", S.otherTeacher, "put", `/result/${ids.result}/remarks`, { teacherRemarks: "intruder" }],
      ["subject teacher writes class-teacher remarks", S.mathTeacher, "put", `/result/${ids.result}/remarks`, { teacherRemarks: "intruder" }],
      ["teacher writes principal remarks", S.classTeacher, "put", `/result/${ids.result}/remarks`, { principalRemarks: "intruder" }],
      ["unassigned teacher compiles results", S.otherTeacher, "post", `/result/compile`, { classId: ids.class, academicYear: "2026-2027", term: "FIRST" }],
      ["other teacher answers a question", S.otherTeacher, "post", `/qa/questions/${ids.question}/answer`, { answer: "intruder" }],
      ["class teacher answers a question sent to maths", S.classTeacher, "post", `/qa/questions/${ids.question}/answer`, { answer: "intruder" }],
      ["other teacher shares a private question", S.otherTeacher, "put", `/qa/questions/${ids.question}/share`, { shared: true }],
      ["other teacher closes a question", S.otherTeacher, "put", `/qa/questions/${ids.question}/close`],
      ["maths teacher completes the class teacher's report", S.mathTeacher, "post", `/report/requests/${ids.pendingReport}/complete`, { behaviourRating: 1, remarks: "intruder" }],
      ["maths teacher rejects the class teacher's report", S.mathTeacher, "post", `/report/requests/${ids.pendingReport}/reject`, { reason: "intruder reason" }],
      ["unassigned teacher files a progress report", S.otherTeacher, "post", `/report/progress`, { studentId: ids.student, behaviourRating: 1, remarks: "intruder" }],
      ["teacher edits the principal's announcement", S.otherTeacher, "put", `/communication/announcements/${ids.announcement}`, { title: "Intruder" }],
      ["teacher deletes the principal's announcement", S.otherTeacher, "delete", `/communication/announcements/${ids.announcement}`],
      ["teacher edits an exam", S.classTeacher, "put", `/exams/${ids.exam}`, { name: "Intruder" }],
    ];
    const problems: string[] = [];
    for (const [label, actor, method, url, body] of cases) {
      const res = await send(actor, method, url, body);
      if (label.startsWith("s2 edits s1's profile")) {
        if (res.status >= 500) problems.push(`${label} → ${res.status}`);
        continue; // own profile update is allowed; the row check below proves s1 was untouched
      }
      if (label.includes("unregisters") && res.status === 200 && res.body?.data?.removed === 0) continue; // nothing matched, nothing removed
      if (![400, 403, 404].includes(res.status)) problems.push(`${label} → ${res.status} ${(res.text ?? "").slice(0, 120)}`);
    }
    expect(problems).toEqual([]);
    expect(await rows()).toBe(before);
    const s1 = await prisma.student.findUniqueOrThrow({ where: { userId: ids.student } });
    expect(s1.rollNumber).not.toBe("HACK");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: S.s2.id } })).role).toBe("STUDENT");
  }, 300000);
});
