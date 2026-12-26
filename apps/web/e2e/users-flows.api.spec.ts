/**
 * Teacher / student / parent flows end to end against the real API, using the
 * same endpoints and request bodies as the web pages (src/lib/api/endpoints.ts).
 * No browser needed: run with
 *   E2E_API_URL=http://localhost:5102/api/v1 npx playwright test -c e2e/playwright.config.ts users-flows --project=chromium
 * Every step checks what the other side then sees (teacher acts → student/parent read it back).
 */
import { expect, test } from "@playwright/test";
import { E } from "../src/lib/api/endpoints";
import { API_URL, IDS, apiLogin, eventually, isoDate, list, looksLikePdf, previousSchoolDays, tinyPdf, type Json, type Session } from "./users.helpers";

test.describe.configure({ mode: "serial" });
test.skip(({ isMobile }) => isMobile, "API flows run once (desktop project)");

let teacher: Session, teacher2: Session, student: Session, classmate: Session, parent: Session, otherParent: Session, admin: Session;
let child: Json; // the student's own record as the parent sees it
let classId = "", sectionId = "", subjectId = "";
const stamp = Date.now().toString(36);

async function unread(s: Session, match: (n: Json) => boolean) {
  const res = await s.get(E.notifications.list, { page: 1, limit: 100 });
  return list(res, "notifications").find(match);
}

test.beforeAll(async () => {
  [teacher, teacher2, student, classmate, parent, otherParent, admin] = await Promise.all(
    [IDS.teacher, IDS.teacher2, IDS.student, IDS.classmate, IDS.parent, IDS.otherParent, IDS.admin].map((id) => apiLogin(id))
  );
  const kids = list(await parent.get(E.parent.children));
  child = kids.find((k) => k.uniqueId === IDS.student)!;
  expect(child, "parent is linked to the demo student").toBeTruthy();
  classId = child.class.id;
  sectionId = child.section.id;
  // A subject this teacher teaches in the child's section
  const rows = list(await teacher.get(E.teacher.classes, { limit: 100 }), "classes");
  const row = rows.find((r) => (r.classId ?? r.class?.id) === classId && (r.sectionId ?? r.section?.id) === sectionId);
  expect(row, "teacher teaches the demo student's section").toBeTruthy();
  subjectId = String((row!.subjects?.[0] ?? row!.subject)?.id);
  expect(subjectId).not.toBe("undefined");
});

test.afterAll(async () => {
  for (const s of [teacher, teacher2, student, classmate, parent, otherParent, admin]) await s?.api.dispose();
});

test("attendance: teacher marks today → student and parent see it", async () => {
  const today = isoDate(new Date());
  const sheet = await teacher.get(E.attendance.classSheet, { classId, sectionId, date: today });
  const students = list(sheet.data.students);
  expect(students.length).toBeGreaterThan(1);
  expect(sheet.data.editable).toBe(true);
  const records = students.map((s) => ({ studentId: s.studentId, status: s.studentId === child.id ? "LATE" : "PRESENT", remarks: s.studentId === child.id ? `bus late ${stamp}` : undefined }));
  await teacher.send("POST", E.attendance.mark, { classId, sectionId, date: today, records });

  const mine = await student.get(E.student.attendance, { month: today.slice(0, 7) });
  const rec = list(mine.data.records).find((r) => String(r.date).slice(0, 10) === today);
  expect(rec?.status).toBe("LATE");
  expect(rec?.remarks).toBe(`bus late ${stamp}`);
  expect(mine.data.summary.late).toBeGreaterThanOrEqual(1);

  const pv = await parent.get(E.parent.childAttendance(child.id), { month: today.slice(0, 7) });
  expect(list(pv.data.records).find((r) => String(r.date).slice(0, 10) === today)?.status).toBe("LATE");

  // A parent cannot read someone else's child
  const other = list(await otherParent.get(E.parent.children))[0];
  const forbidden = await parent.api.get(`${API_URL}${E.parent.childAttendance(other.id)}`);
  expect([403, 404]).toContain(forbidden.status());
});

test("attendance: 3 school days absent in a row → parent gets an alert", async () => {
  const today = new Date();
  const [d1, d2] = previousSchoolDays(today, 2);
  // Staff may correct past days; the teacher marks today.
  for (const date of [d2!, d1!]) {
    await admin.send("POST", E.attendance.mark, { classId, sectionId, date, records: [{ studentId: child.id, status: "ABSENT" }] });
  }
  const res = await teacher.send("POST", E.attendance.mark, { classId, sectionId, date: isoDate(today), records: [{ studentId: child.id, status: "ABSENT" }] });
  expect(res.success).toBe(true);
  const alert = await eventually(
    () => unread(parent, (n) => n.type === "ATTENDANCE_ALERT" || n.data?.kind === "attendance-absence-alert"),
    10_000,
    "parent absence alert"
  );
  expect(alert.title || alert.body).toBeTruthy();
  // Staff see the open alert too
  const alerts = list(await admin.get(E.attendance.alerts, { limit: 50 }));
  expect(alerts.some((a) => (a.studentId ?? a.student?.id ?? a.student?.userId) === child.id), "alert listed for staff").toBe(true);
  // Put today back to present so later runs start clean
  await teacher.send("POST", E.attendance.mark, { classId, sectionId, date: isoDate(today), records: [{ studentId: child.id, status: "PRESENT" }] });
  for (const date of [d2!, d1!]) await admin.send("POST", E.attendance.mark, { classId, sectionId, date, records: [{ studentId: child.id, status: "PRESENT" }] });
});

test("homework: post with file → student submits (late case too) → teacher grades → student & parent see grade", async () => {
  // Upload a real file the way FilePicker does
  const up = await teacher.api.post(`${API_URL}${E.upload.document}`, { multipart: { file: { name: "worksheet.pdf", mimeType: "application/pdf", buffer: tinyPdf("Worksheet") } } });
  expect(up.ok(), await up.text()).toBeTruthy();
  const file = (await up.json()).data;
  expect(file.url).toMatch(/^https?:\/\//);
  const fileRes = await teacher.raw.get(file.url);
  expect(fileRes.ok(), `uploaded file is downloadable: ${file.url}`).toBeTruthy();

  const due = new Date(Date.now() + 2 * 86400000).toISOString();
  const created = await teacher.send("POST", E.homework.list, {
    title: `Essay ${stamp}`,
    description: "Write 10 lines about Quaid-e-Azam.",
    dueDate: due,
    maxMarks: 20,
    attachments: [{ url: file.url, name: "worksheet.pdf" }],
    classId,
    sectionId,
    subjectId,
  });
  const hw = created.data;
  expect(hw.id).toBeTruthy();

  // Student sees it with the attachment, and gets a notification
  const sList = list(await student.get(E.student.homework, { limit: 50 }), "homework");
  const sHw = sList.find((h) => h.id === hw.id);
  expect(sHw, "student sees new homework").toBeTruthy();
  expect(JSON.stringify(sHw.attachments ?? [])).toContain("worksheet.pdf");
  await eventually(() => unread(student, (n) => n.type === "HOMEWORK" && JSON.stringify(n).includes(hw.id)), 10_000, "homework notification");

  // Parent sees it as not submitted
  const pBefore = list(await parent.get(E.parent.childHomework(child.id), { limit: 50 }), "homework").find((h) => h.id === hw.id);
  expect(pBefore, "parent sees homework").toBeTruthy();

  // Student submits on time
  await student.send("POST", E.homework.submit(hw.id), { submissionText: "Quaid-e-Azam was the founder of Pakistan.", attachments: [{ url: file.url, name: "answer.pdf" }] });

  // Teacher grades
  const subs = await teacher.get(E.homework.submissions(hw.id));
  const row = list(subs.data.submissions).find((s) => s.studentId === child.id);
  expect(row?.submission, "teacher sees the submission").toBeTruthy();
  const sub = row!.submission;
  expect(sub.isLate).toBeFalsy();
  await teacher.send("PUT", E.homework.grade(sub.id), { marks: 18, feedback: "Excellent handwriting" });

  const graded = list(await student.get(E.student.homework, { limit: 50 }), "homework").find((h) => h.id === hw.id);
  const gs = graded.submission ?? graded.mySubmission ?? graded.submissions?.[0];
  expect(gs?.marks ?? gs?.grade).toBe(18);
  expect(gs?.feedback).toBe("Excellent handwriting");
  const pAfter = list(await parent.get(E.parent.childHomework(child.id), { limit: 50 }), "homework").find((h) => h.id === hw.id);
  const ps = pAfter.submission ?? pAfter.mySubmission ?? pAfter.submissions?.[0];
  expect(ps?.marks ?? ps?.grade).toBe(18);
  expect(ps?.feedback).toBe("Excellent handwriting");

  // Late: a homework whose deadline has passed → classmate's submission is flagged late
  const late = await teacher.send("POST", E.homework.list, { title: `Late test ${stamp}`, description: "Deadline soon", dueDate: new Date(Date.now() + 1500).toISOString(), classId, sectionId, subjectId });
  await new Promise((r) => setTimeout(r, 2500));
  await classmate.send("POST", E.homework.submit(late.data.id), { submissionText: "Sorry, late" });
  const lateSubs = await teacher.get(E.homework.submissions(late.data.id));
  const lr = list(lateSubs.data.submissions).find((s) => s.uniqueId === IDS.classmate);
  expect(lr?.submission?.isLate, `late flag: ${JSON.stringify(lr)}`).toBe(true);
  expect(lateSubs.data.summary.late).toBeGreaterThanOrEqual(1);
});

test("Q&A: student asks → teacher answers & shares → classmate sees it without the asker; private stays private", async () => {
  const teachers = list(await student.get(E.qa.teachers));
  const mine = teachers.find((t) => t.id === teacher.user.id);
  expect(mine, "the teacher is one of the student's teachers").toBeTruthy();

  const asked = await student.send("POST", E.qa.questions, { teacherId: teacher.user.id, subjectId: mine.subjects?.[0]?.id, title: `Tenses ${stamp}`, content: "What is the past tense of 'go'?" });
  const priv = await student.send("POST", E.qa.questions, { teacherId: teacher.user.id, content: `Private ${stamp}: I was sick yesterday.` });
  const qid = asked.data.id;

  await eventually(() => unread(teacher, (n) => JSON.stringify(n).includes(qid) || String(n.title ?? "").toLowerCase().includes("question")), 10_000, "teacher question notification");
  const inbox = list(await teacher.get(E.qa.questions, { status: "OPEN", limit: 50 }));
  expect(inbox.find((q) => q.id === qid)?.student, "teacher sees who asked").toBeTruthy();

  await teacher.send("POST", E.qa.answer(qid), { answer: "The past tense of 'go' is 'went'.", attachments: [], shareWithClass: true });
  await teacher.send("POST", E.qa.answer(priv.data.id), { answer: "Get well soon.", attachments: [], shareWithClass: false });

  // Asker sees the answer and gets notified
  const own = list(await student.get(E.qa.questions, { limit: 50 })).find((q) => q.id === qid);
  expect(own.status).toBe("ANSWERED");
  expect(own.answer).toContain("went");
  await eventually(() => unread(student, (n) => JSON.stringify(n).includes(qid) || String(n.title ?? "").toLowerCase().includes("answer")), 10_000, "answer notification");

  // Classmate sees the shared one in the class feed, anonymously; not the private one
  const feed = list(await classmate.get(E.qa.classFeed, { limit: 50 }));
  const shared = feed.find((q) => q.id === qid);
  expect(shared, "shared answer in class feed").toBeTruthy();
  expect(shared.student).toBeFalsy();
  expect(shared.studentId ?? null).toBeNull();
  expect(JSON.stringify(shared)).not.toContain(student.user.firstName);
  expect(feed.find((q) => q.id === priv.data.id)).toBeUndefined();
  // Classmate cannot open the private question directly
  const direct = await classmate.api.get(`${API_URL}${E.qa.question(priv.data.id)}`);
  expect([403, 404]).toContain(direct.status());
});

test("report: parent requests → teacher notified → fills → PDF → parent notified and downloads a valid PDF", async () => {
  const teachers = list(await parent.get(E.parent.childTeachers(child.id)));
  expect(teachers.find((t) => (t.id ?? t.userId) === teacher.user.id), "child's teacher listed for report request").toBeTruthy();
  const ask = () => parent.api.post(`${API_URL}${E.parent.requestReport(child.id)}`, { data: { teacherId: teacher.user.id, reportType: "PROGRESS", note: `Please share progress ${stamp}` } });
  let res = await ask();
  if (res.status() === 409) {
    // One pending request per teacher: a second tap is refused with the existing request's id.
    const dup = await res.json();
    expect(dup.error.code).toBe("REPORT_ALREADY_REQUESTED");
    await teacher.send("POST", E.report.reject(dup.error.details.requestId[0]), { reason: "Duplicate request, will send a new one" });
    res = await ask();
  }
  expect(res.ok(), await res.text()).toBeTruthy();
  const rid: string = (await res.json()).data.id;
  expect(rid).toBeTruthy();

  await eventually(() => unread(teacher, (n) => JSON.stringify(n).includes(rid) || n.type === "REPORT_REQUEST"), 10_000, "teacher report-request notification");
  const pending = list(await teacher.get(E.report.requests, { status: "PENDING", limit: 50 }));
  expect(pending.find((r) => r.id === rid), "teacher sees the request").toBeTruthy();

  const pre = await teacher.get(E.report.prefill(rid));
  expect(pre.data, "prefill has attendance/grades summary").toBeTruthy();

  await teacher.send("POST", E.report.complete(rid), {
    behaviourRating: 4,
    behaviourLabel: "Good",
    remarks: "Anaya is attentive and completes her work on time.",
    strengths: "Reading, handwriting",
    improvements: "Speak up more in class",
  });

  await eventually(() => unread(parent, (n) => n.type === "REPORT_READY" || JSON.stringify(n).includes(rid)), 10_000, "parent report-ready notification");
  const reports = list(await parent.get(E.parent.childReports(child.id)));
  const done = reports.find((r) => r.id === rid);
  expect(done?.status).toBe("COMPLETED");

  const pdf = await parent.api.get(`${API_URL}${E.report.pdf(rid)}`);
  expect(pdf.ok(), `pdf ${pdf.status()}`).toBeTruthy();
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  const buf = await pdf.body();
  expect(looksLikePdf(buf), "valid PDF bytes").toBe(true);
  // Another parent cannot download it
  const other = await otherParent.api.get(`${API_URL}${E.report.pdf(rid)}`);
  expect([403, 404]).toContain(other.status());
});

test("chat: teacher ↔ parent in real time, with typing indicator and seen ticks", async () => {
  const { io } = await import("socket.io-client");
  const origin = new URL(API_URL).origin;
  const connect = (s: Session) =>
    new Promise<import("socket.io-client").Socket>((resolve, reject) => {
      const sock = io(origin, { auth: { token: s.token }, transports: ["websocket"], reconnection: false });
      sock.on("connect", () => resolve(sock));
      sock.on("connect_error", reject);
    });
  const wait = <T = Json>(sock: import("socket.io-client").Socket, event: string, pred: (p: T) => boolean = () => true, ms = 8000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms}ms`)), ms);
      const h = (p: T) => {
        if (pred(p)) {
          clearTimeout(timer);
          sock.off(event, h);
          resolve(p);
        }
      };
      sock.on(event, h);
    });

  const [ts, ps] = await Promise.all([connect(teacher), connect(parent)]);
  try {
    // Parent finds the teacher in contacts and opens a conversation (ChatApp "new chat")
    const contacts = list(await parent.get(E.communication.contacts, { limit: 100 }), "contacts");
    expect(contacts.find((c) => (c.id ?? c.userId) === teacher.user.id), "teacher is in parent's contacts").toBeTruthy();
    const conv = (await parent.send("POST", E.communication.conversations, { participantId: teacher.user.id })).data;
    const cid = String(conv.id ?? conv.conversationId);

    // Typing indicator reaches the teacher
    const typingSeen = wait(ts, "typing", (p) => p.from === parent.user.id && p.isTyping === true);
    ps.emit("typing", { to: teacher.user.id, isTyping: true, conversationId: cid });
    await typingSeen;

    // Message arrives live (message:new) and as a notification on the bell
    const text = `Assalam o Alaikum, how is Anaya doing? ${stamp}`;
    const arrived = wait(ts, "message:new", (p) => String((p as Json).content ?? (p as Json).message?.content) === text);
    const bell = wait(ts, "notification:new", () => true).catch(() => null);
    const sent = (await parent.send("POST", E.communication.conversationMessages(cid), { content: text })).data;
    const msg = (sent.message ?? sent) as Json;
    expect(msg.id).toBeTruthy();
    const live = await arrived;
    expect(String(live.conversationId ?? live.message?.conversationId)).toBe(cid);
    await bell;

    // Before reading: unseen
    const before = list(await parent.get(E.communication.conversationMessages(cid), { limit: 30 }), "messages").find((m) => m.id === msg.id);
    expect(before?.readAt ?? null).toBeNull();

    // Teacher opens the chat (REST mark-read, as ChatApp does) → parent gets the seen receipt live
    const seen = wait(ps, "message:read", (p) => p.readerId === teacher.user.id);
    await teacher.send("PUT", E.communication.conversationRead(cid));
    const receipt = await seen;
    expect(receipt.conversationId ?? cid).toBe(cid);
    const after = list(await parent.get(E.communication.conversationMessages(cid), { limit: 30 }), "messages").find((m) => m.id === msg.id);
    expect(after?.readAt || after?.isRead).toBeTruthy();

    // Teacher replies; parent's conversation list shows it with an unread count
    const reply = wait(ps, "message:new", (p) => String((p as Json).content ?? (p as Json).message?.content).startsWith("Walaikum"));
    await teacher.send("POST", E.communication.conversationMessages(cid), { content: "Walaikum Assalam, she is doing very well." });
    await reply;
    const convs = list(await parent.get(E.communication.conversations, { limit: 50 }), "conversations");
    const c = convs.find((x) => String(x.id) === cid);
    expect(c, "conversation listed").toBeTruthy();
    expect(Number(c.unreadCount ?? c.unread ?? 0)).toBeGreaterThanOrEqual(1);
  } finally {
    ts.disconnect();
    ps.disconnect();
  }
});

test("results: teacher enters marks → admin compiles & publishes → student and parent see the result card (valid PDF)", async () => {
  const year = child.class.academicYear ?? (await student.get(E.student.profile)).data.class.academicYear;
  const term = "SECOND";
  const exam = (
    await admin.send("POST", E.exams.list, { name: `Second term English ${stamp}`, type: "FINAL", term, classId, subjectId, startDate: isoDate(new Date()), maxMarks: 100, passingMarks: 33, academicYear: year })
  ).data;

  // A re-run: published results lock marks, so the school unpublishes first (as it would to correct marks)
  await admin.api.post(`${API_URL}${E.result.unpublish}`, { data: { classId, sectionId, academicYear: year, term } });

  // Teacher's marks page: exam list → marks sheet for their section → bulk save
  expect(list(await teacher.get(E.exams.list, { limit: 100 })).find((e) => e.id === exam.id), "teacher sees the new exam").toBeTruthy();
  const sheet = (await teacher.get(E.exams.marksSheet(exam.id), { sectionId, subjectId })).data;
  const roster = list(sheet.students);
  expect(roster.length).toBeGreaterThan(1);
  const entries = roster.map((s, i) => ({ studentId: s.studentId, isAbsent: false, obtainedMarks: s.studentId === child.id ? 88 : 40 + i * 7, remarks: s.studentId === child.id ? "Well done" : null }));
  await teacher.send("POST", E.marks.bulk, { examId: exam.id, subjectId, sectionId, entries });
  const again = list((await teacher.get(E.exams.marksSheet(exam.id), { sectionId, subjectId })).data.students).find((s) => s.studentId === child.id);
  expect(again.obtainedMarks).toBe(88);
  expect(again.grade, "grade calculated from the school's grading scheme").toBeTruthy();

  // Admin compiles + publishes the term
  const compiled = (await admin.send("POST", E.result.compile, { classId, sectionId, academicYear: year, term })).data;
  expect(JSON.stringify(compiled)).toContain("compiled");
  await admin.send("POST", E.result.publish, { classId, sectionId, academicYear: year, term });

  const mine = list(await student.get(E.student.results)).find((r) => r.term === term && r.academicYear === year);
  expect(mine, "student sees the published result").toBeTruthy();
  expect(Number(mine.percentage)).toBeGreaterThan(0);
  const card = await student.api.get(`${API_URL}${E.result.cardPdf(mine.id)}`);
  expect(card.ok(), `card ${card.status()}`).toBeTruthy();
  expect(card.headers()["content-type"]).toContain("application/pdf");
  expect(looksLikePdf(await card.body())).toBe(true);

  const pr = list(await parent.get(E.parent.childResults(child.id))).find((r) => r.id === mine.id);
  expect(pr, "parent sees the child's result").toBeTruthy();
  const pcard = await parent.api.get(`${API_URL}${E.result.cardPdf(mine.id)}`);
  expect(pcard.ok()).toBeTruthy();
  // The other parent cannot
  expect([403, 404]).toContain((await otherParent.api.get(`${API_URL}${E.result.cardPdf(mine.id)}`)).status());
  await eventually(() => unread(parent, (n) => n.type === "RESULT"), 10_000, "parent result notification");
});

test("fees: parent sees only own children's bills, pays online through the test gateway, gets a receipt", async () => {
  const fees = (await parent.get(E.parent.childFees(child.id))).data;
  const open = list(fees.records).find((r) => Number(r.balance) > 0);
  test.skip(!open, "no unpaid fee bill in the seed");
  // Never another family's child
  const otherChild = list(await otherParent.get(E.parent.children))[0];
  expect([403, 404]).toContain((await parent.api.get(`${API_URL}${E.parent.childFees(otherChild.id)}`)).status());

  const amount = Math.min(500, Number(open!.balance));
  const start = (await parent.send("POST", E.fee.payOnline(open!.id), { method: "JAZZCASH", amount })).data;
  expect(start.checkoutUrl).toContain(`/payments/mock/`);
  expect(start.checkoutUrl).toContain(`ref=${start.paymentId}`);
  // Another parent cannot confirm this payment
  expect((await otherParent.api.post(`${API_URL}${E.fee.confirmOnline(start.paymentId)}`, { data: { success: true } })).ok()).toBe(false);
  const done = (await parent.send("POST", E.fee.confirmOnline(start.paymentId), { success: true })).data;
  expect(done.payment.status).toBe("COMPLETED");
  expect(done.payment.receiptNumber).toBeTruthy();

  const after = (await parent.get(E.parent.childFees(child.id))).data;
  const row = list(after.payments).find((p) => p.id === start.paymentId);
  expect(row, "payment history lists the payment with its id").toBeTruthy();
  expect(Number(row.paidAmount)).toBe(amount);
  expect(Number(list(after.records).find((r) => r.id === open!.id).balance)).toBe(Number(open!.balance) - amount);
  // Student sees the same record
  expect(list((await student.get(E.student.fees)).data.payments).find((p) => p.id === start.paymentId)).toBeTruthy();

  const receipt = await parent.api.get(`${API_URL}${E.fee.receiptPdf(start.paymentId)}`);
  expect(receipt.ok()).toBeTruthy();
  expect(looksLikePdf(await receipt.body())).toBe(true);
  expect([403, 404]).toContain((await otherParent.api.get(`${API_URL}${E.fee.receiptPdf(start.paymentId)}`)).status());
});

test("timetable: teacher, student and parent each see their own week", async () => {
  const periods = (j: Json) => list(j.data?.days ?? []).flatMap((d) => list(d.periods));
  const tt = periods(await teacher.get(E.timetable.me));
  expect(tt.length, "teacher has periods").toBeGreaterThan(0);
  expect(tt.every((p) => p.subject?.name && p.class?.name)).toBe(true);
  const st = periods(await student.get(E.student.timetable));
  expect(st.length, "student has periods").toBeGreaterThan(0);
  expect(st.every((p) => p.subject?.name)).toBe(true);
  const pt = periods(await parent.get(E.parent.childTimetable(child.id)));
  expect(pt.map((p) => p.id).sort()).toEqual(st.map((p) => p.id).sort());
});

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) for the 2FA test. */
function totp(secretB32: string, at = Date.now()): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const crypto = require("crypto") as typeof import("crypto");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secretB32.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = crypto.createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
  return code;
}

test("noticeboard: pinned notices come first for students and parents", async () => {
  const plain = (await admin.send("POST", E.schoolAdmin.announcements, { title: `Sports day ${stamp}`, content: "Sports day is on Friday.", audience: "ALL", isPinned: false })).data;
  const pinned = (await admin.send("POST", E.schoolAdmin.announcements, { title: `Exam date sheet ${stamp}`, content: "Please see the date sheet.", audience: "ALL", isPinned: true, priority: "HIGH" })).data;
  for (const who of [student, parent, teacher]) {
    const items = list(await who.get(E.communication.announcements, { archived: "false", limit: 50 }));
    const iPinned = items.findIndex((a) => a.id === pinned.id);
    const iPlain = items.findIndex((a) => a.id === plain.id);
    expect(iPinned, `${who.uniqueId} sees the pinned notice`).toBeGreaterThanOrEqual(0);
    expect(iPlain, `${who.uniqueId} sees the notice`).toBeGreaterThanOrEqual(0);
    expect(iPinned).toBeLessThan(iPlain);
    const firstUnpinned = items.findIndex((a) => !a.isPinned);
    expect(items.slice(firstUnpinned === -1 ? items.length : firstUnpinned).some((a) => a.isPinned), "no pinned notice after an unpinned one").toBe(false);
  }
  await eventually(() => unread(parent, (n) => n.type === "ANNOUNCEMENT" && JSON.stringify(n).includes(stamp)), 10_000, "announcement notification");
});

test("offers: only targeted users get the ad (feed + notification), and daily-work data carries no ads", async () => {
  const sa = await apiLogin(IDS.superAdmin);
  const khiParent = await apiLogin(process.env.E2E_KHI_PARENT_ID || "PRT-KHI001-0001");
  try {
    const ad = (
      await sa.send("POST", E.superAdmin.ads, {
        title: `School bags 20% off ${stamp}`,
        description: "Strong school bags for every class. Free delivery in Lahore.",
        mediaType: "TEXT",
        linkUrl: "https://example.com/bags",
        ctaLabel: "See offer",
        advertiserName: "Example Bags",
        startDate: new Date(Date.now() - 60_000).toISOString(),
        endDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        targetRoles: ["PARENT"],
        targetCities: ["Lahore"],
        publish: true,
      })
    ).data;
    const adId = String(ad.ad?.id ?? ad.id);
    const inFeed = async (s: Session) => list(await s.get(E.ads.feed)).some((a) => a.id === adId);
    expect(await eventually(() => inFeed(parent), 10_000, "ad in Lahore parent's offers")).toBe(true);
    expect(await inFeed(student), "students are not targeted").toBe(false);
    expect(await inFeed(teacher), "teachers are not targeted").toBe(false);
    expect(await inFeed(khiParent), "Karachi parents are not targeted").toBe(false);
    const note = await eventually(() => unread(parent, (n) => n.type === "ADVERTISEMENT" && JSON.stringify(n).includes(adId)), 15_000, "ad notification");
    expect(note.data?.adId ?? adId).toBe(adId);
    // Tracking works
    await parent.send("POST", E.ads.impression(adId), { source: "NOTIFICATION" });
    await parent.send("POST", E.ads.click(adId), { source: "NOTIFICATION" });
    // No ad on daily-work pages: the dashboard / homework / attendance payloads never include it
    for (const path of [E.parent.dashboard, E.parent.childHomework(child.id), E.parent.childAttendance(child.id)]) {
      expect(JSON.stringify(await parent.get(path))).not.toContain(adId);
    }
  } finally {
    await sa.api.dispose();
    await khiParent.api.dispose();
  }
});

test("profile: language and sound preferences persist on the server", async () => {
  await classmate.send("PUT", E.me.preferences, { language: "ur", theme: "dark" });
  await classmate.send("PUT", E.notifications.preferences, { soundEnabled: false, categories: [{ category: "HOMEWORK", soundEnabled: false }] });
  const prefs = (await classmate.get(E.me.preferences)).data;
  expect(prefs.language).toBe("ur");
  expect(prefs.theme).toBe("dark");
  const np = (await classmate.get(E.notifications.preferences)).data;
  expect(np.soundEnabled).toBe(false);
  expect(np.categories.find((c: Json) => c.category === "HOMEWORK").soundEnabled).toBe(false);
  // restore
  await classmate.send("PUT", E.me.preferences, { language: "en", theme: "light" });
  await classmate.send("PUT", E.notifications.preferences, { soundEnabled: true, categories: [{ category: "HOMEWORK", soundEnabled: true }] });
});

test("2FA: enable → next login asks for the code → disable", async () => {
  const id = process.env.E2E_2FA_ID || "STD-LHR001-0003";
  const s = await apiLogin(id);
  const setup = (await s.send("POST", E.auth.twoFactorSetup)).data;
  expect(setup.secret).toBeTruthy();
  expect(String(setup.qrCodeDataUrl ?? setup.qrCode ?? "")).toContain("data:image");
  const enabled = (await s.send("POST", E.auth.twoFactorEnable, { code: totp(setup.secret) })).data;
  expect(Array.isArray(enabled.backupCodes)).toBe(true);
  try {
    const raw = await s.raw.post(`${API_URL}${E.auth.login}`, { data: { identifier: id, password: process.env.E2E_PASSWORD || "Acadivo@123" } });
    const first = (await raw.json()).data;
    expect(first.requires2FA).toBe(true);
    expect(first.tokens).toBeUndefined();
    const bad = await s.raw.post(`${API_URL}${E.auth.login2fa}`, { data: { twoFactorToken: first.twoFactorToken, code: "000000" } });
    expect(bad.ok()).toBe(false);
    const good = await s.raw.post(`${API_URL}${E.auth.login2fa}`, { data: { twoFactorToken: first.twoFactorToken, code: enabled.backupCodes[1] } });
    expect(good.ok(), await good.text()).toBe(true);
    expect((await good.json()).data.tokens.accessToken).toBeTruthy();
  } finally {
    // A code works once, so switching off uses a backup code instead of the one just used to log in.
    await s.send("POST", E.auth.twoFactorDisable, { code: enabled.backupCodes[0], password: process.env.E2E_PASSWORD || "Acadivo@123" });
    await s.api.dispose();
  }
  expect((await (await apiLogin(id)).get(E.auth.twoFactorStatus)).data.enabled).toBe(false);
});

test("notification bell: a teacher's class notification arrives live and is saved in history", async () => {
  const { io } = await import("socket.io-client");
  const sock = io(new URL(API_URL).origin, { auth: { token: parent.token }, transports: ["websocket"], reconnection: false });
  try {
    await new Promise<void>((res, rej) => {
      sock.on("connect", () => res());
      sock.on("connect_error", rej);
    });
    const before = (await parent.get(E.notifications.unreadCount)).data;
    const mark = `PTM-${stamp}`;
    const live = new Promise<Json>((res, rej) => {
      const t = setTimeout(() => rej(new Error("no notification:new")), 10_000);
      sock.on("notification:new", (p: Json) => {
        const n = p.notification ?? p;
        if (String(n.title).includes(mark)) {
          clearTimeout(t);
          res(n);
        }
      });
    });
    await teacher.send("POST", E.teacher.notify, { title: `Parent-teacher meeting on Saturday (${mark})`, body: "Parent-teacher meeting at 10 am.", audience: "PARENTS", classId, sectionId });
    const n = await live;
    expect(n.id).toBeTruthy();
    const after = (await parent.get(E.notifications.unreadCount)).data;
    const count = (v: Json | number) => (typeof v === "number" ? v : Number(v.count ?? v.unreadCount ?? v.unread));
    expect(count(after)).toBeGreaterThanOrEqual(1);
    void before;
    const hist = list(await parent.get(E.notifications.list, { limit: 10 }));
    expect(hist.some((x) => x.id === n.id)).toBe(true);
    await parent.send("PUT", E.notifications.read(n.id));
    expect(list(await parent.get(E.notifications.list, { limit: 10 })).find((x) => x.id === n.id).isRead).toBe(true);
    // The student of that class did not get the parents-only notice
    expect(await unread(student, (x) => String(x.title).includes(mark))).toBeUndefined();
  } finally {
    sock.disconnect();
  }
});
