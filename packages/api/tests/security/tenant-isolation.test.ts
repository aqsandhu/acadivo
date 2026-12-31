/**
 * Cross-tenant isolation (OWASP API1 — Broken Object Level Authorization).
 *
 * Two fully populated schools, A and B. Every parametrised route of the API is called by every
 * role of school A with school B's ids (and, for list routes, with B's ids as filters). Passes
 * only when:
 *   - no call succeeds (never 2xx), and none crashes (never 5xx);
 *   - the refusal is 403/404 (or a 400/409/422 validation refusal) — consistently "not yours";
 *   - nothing of school B (its marker text, people or ids) appears in any response;
 *   - afterwards school B's data is byte-for-byte what it was (no foreign write got through).
 */
import { app, request, getApp } from "../helpers";
import { listRoutes, RouteInfo, routeKey } from "./routes";
import { resolve } from "./resolve";
import { seedSchool, snapshot, SeededSchool, prisma, FUser } from "./fixtures";

type Ids = Record<string, string>;
import { signToken } from "../../src/utils/jwt";
const API = "/api/v1";

/** Not tenant resources: platform admin (super admin only), ads (global), own sessions, template name. */
const NOT_TENANT_SCOPED = /^\/api\/v1\/(super-admin|advertisement|auth\/sessions|import\/template)\//;

/** Valid bodies, so a missing tenant check cannot hide behind a validation error. */
function bodyFor(key: string, b: Ids, a: Ids): Record<string, unknown> | undefined {
  const k = key.replace(API, "");
  const person = { firstName: "Hacked", city: "Hackville" };
  const bodies: Record<string, Record<string, unknown>> = {
    "PUT /school-admin/teachers/:id": person, "PATCH /school-admin/teachers/:id": person,
    "PUT /school-admin/staff/:id": person, "PATCH /school-admin/staff/:id": person,
    "PUT /school-admin/students/:id": person, "PATCH /school-admin/students/:id": person,
    "PUT /school-admin/parents/:id": person, "PATCH /school-admin/parents/:id": person,
    "POST /school-admin/students/:id/parents": { existingParentId: a.parent, relation: "GUARDIAN" },
    "PUT /school-admin/classes/:id": { name: "Hacked" }, "PATCH /school-admin/classes/:id": { name: "Hacked" },
    "POST /school-admin/classes/:id/sections": { name: "HX" },
    "PUT /school-admin/sections/:id": { name: "HX" }, "PATCH /school-admin/sections/:id": { name: "HX" },
    "PUT /school-admin/sections/:id/class-teacher": { teacherId: a.teacher },
    "PUT /school-admin/subjects/:id": { name: "Hacked" }, "PATCH /school-admin/subjects/:id": { name: "Hacked" },
    "PUT /school-admin/holidays/:id": { name: "Hacked" }, "PATCH /school-admin/holidays/:id": { name: "Hacked" },
    "PUT /school-admin/announcements/:id": { title: "Hacked" }, "PATCH /school-admin/announcements/:id": { title: "Hacked" },
    "PATCH /principal/notices/:id": { title: "Hacked notice" }, "PUT /principal/notices/:id": { title: "Hacked notice" },
    "PATCH /principal/notices/:id/pin": { isPinned: true },
    "POST /parent/children/:studentId/report-requests": { teacherId: b.teacher, reportType: "PROGRESS" },
    "PUT /fee/structures/:id": { name: "Hacked fee" },
    "PUT /fee/discounts/:id": { isActive: false },
    "POST /fee/online/:paymentId/confirm": { success: true },
    "PUT /fee/records/:id": { remarks: "hacked" },
    "POST /fee/records/:id/waive": { reason: "hacked waive" },
    "POST /fee/records/:id/remind": {},
    "POST /fee/records/:id/installments": { count: 2 },
    "POST /fee/records/:id/payments": { amount: 100, method: "CASH" },
    "POST /fee/records/:id/pay-online": { method: "JAZZCASH" },
    "PUT /result/grading-schemes/:id": { name: "Hacked scheme" },
    "PUT /result/:id/remarks": { teacherRemarks: "hacked" },
    "POST /report/requests/:id/complete": { behaviourRating: 1, remarks: "hacked report" },
    "POST /report/requests/:id/reject": { reason: "hacked reject" },
    "POST /communication/conversations/:id/messages": { content: "hacked message" },
    "PUT /communication/announcements/:id": { title: "Hacked" },
    "PUT /communication/announcements/:id/pin": { isPinned: true },
    "POST /qa/questions/:id/answer": { answer: "hacked answer" },
    "PUT /qa/questions/:id/share": { shared: true },
    "PUT /exams/:id": { name: "Hacked exam" },
    "PATCH /exams/:id/status": { status: "CANCELLED" },
    "PUT /homework/submissions/:submissionId/grade": { marks: 1, feedback: "hacked" },
    "PUT /homework/:id": { title: "Hacked homework" },
    "POST /homework/:id/submit": { submissionText: "hacked submission" },
    "PUT /homework/:id/grade": { studentId: b.student, marks: 1 },
    "PUT /timetable/:id": { roomNumber: "H4X" },
    "PUT /attendance/:id": { status: "ABSENT", remarks: "hacked" },
    "PUT /marks/:id": { obtainedMarks: 1 },
    // Phase 2 (P2-C): transport + alumni
    "PUT /transport/drivers/:id": { firstName: "Hacked" },
    "PUT /transport/vehicles/:id": { capacity: 1 },
    "PUT /transport/routes/:id": { name: "Hacked route" },
    "POST /transport/driver/trips/:id/location": { lat: 31.5, lng: 74.3 },
    "POST /transport/driver/trips/:id/riders/:studentId": { status: "BOARDED" },
    "POST /transport/driver/trips/:id/delay": { minutes: 30, note: "hacked" },
    "PUT /alumni/posts/:id": { title: "Hacked post" },
    "POST /alumni/posts/:id/moderate": { decision: "REJECTED", note: "hacked" },
    "POST /alumni/posts/:id/comments": { content: "hacked comment" },
    "POST /alumni/posts/:id/rsvp": { status: "GOING" },
    "POST /alumni/mentorship/requests/:id/decide": { decision: "APPROVE" },
    "POST /alumni/mentorship/requests/:id/respond": { accept: true, reply: "hacked" },
    // Cash office
    "POST /cash/sessions/:id/confirm": { receivedAmount: 400 },
    "POST /cash/reversals/:id/approve": { note: "hacked approve" },
    "POST /cash/reversals/:id/reject": { note: "hacked reject" },
    "PATCH /cash/cashiers/:id": { firstName: "Hacked" },
    "POST /cash/wallets/:studentId/topup": { amount: 100, method: "BANK_TRANSFER", reference: "HACK-1" },
    "POST /cash/fines/:loanId/pay": {},
  };
  return bodies[k];
}

const queryFor: Record<string, string> = { "GET /api/v1/exams/:id/marks-sheet": "sectionId", "GET /api/v1/result/class/:classId/rankings": "academicYear=2026-2027&term=FIRST" };

describe("cross-tenant isolation — school A can never read or change school B", () => {
  let A: SeededSchool;
  let B: SeededSchool;
  let actors: Array<[string, FUser]>;
  let routes: RouteInfo[];
  let bForbidden: string[];

  beforeAll(async () => {
    A = await seedSchool();
    B = await seedSchool();
    actors = [["PRINCIPAL", A.principal], ["ADMIN", A.admin], ["TEACHER", A.classTeacher], ["STUDENT", A.s1], ["PARENT", A.parent1]];
    // Narrow roles: school A's van driver, an alumnus and the cashier probe school B too.
    for (const id of [A.ids.driver, A.ids.alumnus, A.ids.cashier]) {
      const u = await prisma.user.findUniqueOrThrow({ where: { id } });
      const token = signToken({ userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" });
      actors.push([u.role, { id: u.id, uniqueId: u.uniqueId, role: u.role as never, firstName: u.firstName, token }]);
    }
    // The cashier's drawer is open, so "your drawer is closed" cannot hide a missing tenant check.
    const cashier = actors.find(([role]) => role === "CASHIER")![1];
    await request(app).post(`${API}/cash/session/open`).set({ Authorization: `Bearer ${cashier.token}` }).send({ openingFloat: 0 }).expect(201);
    routes = listRoutes(getApp()).filter((r) => r.path.startsWith(API));
    const bUsers = await prisma.user.findMany({ where: { tenantId: B.tenantId }, select: { id: true, uniqueId: true } });
    // The caller may send B's ids in the URL (they come back in error messages at worst); what must never
    // come back is B's content: marker text, account ids and unique ids of B's people.
    bForbidden = [B.marker, ...bUsers.map((u) => u.uniqueId)];
  }, 120000);

  const leaked = (text: string) => bForbidden.find((needle) => text.includes(needle));

  it("every parametrised tenant route is covered by this suite", () => {
    const uncovered = routes
      .filter((r) => r.path.includes(":") && !NOT_TENANT_SCOPED.test(r.path))
      .filter((r) => !resolve(r.path, B.ids))
      .map(routeKey);
    expect(uncovered).toEqual([]);
  });

  it("object routes: B's ids are refused for every role of A, and B's data is untouched", async () => {
    const before = await snapshot(B.tenantId);
    const beforeA = await snapshot(A.tenantId);
    const problems: string[] = [];
    let probes = 0;
    for (const r of routes) {
      if (!r.path.includes(":") || NOT_TENANT_SCOPED.test(r.path)) continue;
      const params = resolve(r.path, B.ids)!;
      let url = r.path.replace(/:([A-Za-z]+)/g, (_m, name) => params[name] ?? params.id);
      const q = queryFor[routeKey(r)];
      if (q) url += q === "sectionId" ? `?sectionId=${B.ids.section}` : `?${q}`;
      const body = bodyFor(routeKey(r), B.ids, A.ids);
      for (const [role, actor] of actors) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let req = (request(app) as any)[r.method.toLowerCase()](url).set({ Authorization: `Bearer ${actor.token}` });
        if (body && r.method !== "GET" && r.method !== "DELETE") req = req.send(body);
        const res = await req;
        probes++;
        const text = res.text ?? JSON.stringify(res.body ?? "");
        if (res.status < 300) problems.push(`${routeKey(r)} as ${role} → ${res.status} (foreign id accepted)`);
        else if (res.status >= 500) problems.push(`${routeKey(r)} as ${role} → ${res.status}`);
        // 402 = a premium feature (e.g. online classes) the attacker's school has not bought: also a refusal
        else if (![400, 402, 403, 404, 409, 422].includes(res.status)) problems.push(`${routeKey(r)} as ${role} → unexpected ${res.status}`);
        const hit = leaked(text);
        if (hit) problems.push(`${routeKey(r)} as ${role} leaked "${hit}"`);
      }
    }
    expect(problems).toEqual([]);
    expect(probes).toBeGreaterThan(600);
    const after = await snapshot(B.tenantId);
    for (const table of Object.keys(before)) expect([table, after[table] === before[table]]).toEqual([table, true]);
    // …and the attacker's own school did not absorb B's records either (e.g. a B parent linked to an A student).
    const afterA = await snapshot(A.tenantId);
    for (const table of ["StudentParent", "ConversationMember", "Message", "ReportRequest", "FeePayment", "HomeworkSubmission"]) {
      expect([table, afterA[table] === beforeA[table]]).toEqual([table, true]);
    }
  }, 600000);

  it("list routes: filtering by B's ids (or naming B's tenant) never returns B's data", async () => {
    const b = B.ids;
    const filters = `studentId=${b.student}&classId=${b.class}&sectionId=${b.section}&teacherId=${b.teacher}&subjectId=${b.subject}&examId=${b.exam}&feeRecordId=${b.feeRecord}&feeStructureId=${b.feeStructure}&parentId=${b.parent}&homeworkId=${b.homework}&userId=${b.student}`;
    const problems: string[] = [];
    const lists = routes.filter((r) => r.method === "GET" && !r.path.includes(":") && !/\/(super-admin|health|metrics)/.test(r.path));
    expect(lists.length).toBeGreaterThan(80);
    for (const r of lists) {
      for (const [role, actor] of actors) {
        for (const qs of [filters, `tenantId=${b.tenant}`, `studentId=${b.student}`, `classId=${b.class}&sectionId=${b.section}`, `search=${B.marker}`]) {
          const res = await request(app).get(`${r.path}?${qs}`).set({ Authorization: `Bearer ${actor.token}` });
          if (res.status >= 500) problems.push(`${routeKey(r)}?${qs.slice(0, 30)} as ${role} → ${res.status}`);
          const hit = leaked(res.text ?? "");
          if (hit) problems.push(`${routeKey(r)}?${qs.slice(0, 30)} as ${role} leaked "${hit}" (${res.status})`);
        }
        const viaHeader = await request(app).get(r.path).set({ Authorization: `Bearer ${actor.token}`, "x-tenant-id": b.tenant });
        if (viaHeader.status < 300 && !/\/(auth|users|user|notifications)\//.test(r.path + "/")) problems.push(`${routeKey(r)} as ${role} accepted x-tenant-id of another school (${viaHeader.status})`);
        if (leaked(viaHeader.text ?? "")) problems.push(`${routeKey(r)} as ${role} leaked via x-tenant-id`);
      }
    }
    expect(problems).toEqual([]);
  }, 600000);

  it("create routes: B's ids inside a request body are refused (no cross-tenant references)", async () => {
    const b = B.ids;
    const a = A.ids;
    const P = A.principal, T = A.classTeacher, S = A.s1, PA = A.parent1;
    const day = new Date(Date.now() + 86400000).toISOString();
    const cases: Array<[string, FUser, string, string, Record<string, unknown>]> = [
      ["attendance for B's class", T, "post", "/attendance/mark", { classId: b.class, sectionId: b.section, records: [{ studentId: b.student, status: "ABSENT" }] }],
      ["attendance: B's student in own class", T, "post", "/attendance/mark", { classId: a.class, sectionId: a.section, records: [{ studentId: b.student, status: "ABSENT" }] }],
      ["homework for B's class", T, "post", "/homework", { classId: b.class, sectionId: b.section, subjectId: b.subject, title: "Hacked", description: "x", dueDate: day }],
      ["exam for B's class", P, "post", "/exams", { name: "Hacked exam", type: "QUIZ", classId: b.class, startDate: day, maxMarks: 10 }],
      ["marks on B's exam", T, "post", "/marks/bulk", { examId: b.exam, sectionId: b.section, entries: [{ studentId: b.student, obtainedMarks: 1 }] }],
      ["timetable with B's teacher", P, "post", "/timetable", { classId: a.class, sectionId: a.section, subjectId: a.subject, teacherId: b.teacher, dayOfWeek: 6, periodNumber: 9, startTime: "15:00", endTime: "15:30" }],
      ["timetable in B's class", P, "post", "/timetable", { classId: b.class, sectionId: b.section, subjectId: b.subject, teacherId: b.teacher, dayOfWeek: 6, periodNumber: 9, startTime: "15:00", endTime: "15:30" }],
      ["fee record for B's student", P, "post", "/fee/records", { studentId: b.student, feeStructureId: a.feeStructure, dueDate: "2027-01-10" }],
      ["fee record with B's structure", P, "post", "/fee/records", { studentId: a.student, feeStructureId: b.feeStructure, dueDate: "2027-01-10" }],
      ["fee generation from B's structure", P, "post", "/fee/records/generate", { feeStructureId: b.feeStructure, dueDate: "2027-01-10" }],
      ["discount for B's student", P, "post", "/fee/discounts", { studentId: b.student, type: "FIXED", value: 10 }],
      ["result compile for B's class", P, "post", "/result/compile", { classId: b.class, academicYear: "2026-2027", term: "FIRST" }],
      ["result publish for B's class", P, "post", "/result/publish", { classId: b.class, academicYear: "2026-2027", term: "SECOND" }],
      ["message to B's teacher", PA, "post", "/communication/messages", { receiverId: b.teacher, content: "hello from another school" }],
      ["conversation with B's teacher", PA, "post", "/communication/conversations", { participantId: b.teacher }],
      ["notify B's users", P, "post", "/communication/notify", { title: "Hacked", body: "x", userIds: [b.student, b.parent] }],
      ["announcement targeting B's class", P, "post", "/communication/announcements", { title: "Hacked notice", content: "x", targetAudience: "CLASS", targetClassId: b.class }],
      ["question to B's teacher", S, "post", "/qa/questions", { teacherId: b.teacher, content: "cross tenant question" }],
      ["report request for B's student", PA, "post", "/report/requests", { studentId: b.student, teacherId: b.teacher }],
      ["report request to B's teacher", PA, "post", "/report/requests", { studentId: a.student, teacherId: b.teacher }],
      ["progress report on B's student", T, "post", "/report/progress", { studentId: b.student, behaviourRating: 3, remarks: "cross tenant" }],
      ["teacher assignment with B's teacher", P, "post", "/school-admin/assignments", { teacherId: b.teacher, subjectId: a.subject, classId: a.class, sectionId: a.section }],
      ["section under B's class", P, "post", "/school-admin/sections", { classId: b.class, name: "HX" }],
      ["student into B's class", P, "post", "/school-admin/students", { firstName: "Hack", classId: b.class, sectionId: b.section, parent: { firstName: "Hack", phone: "03001234599" } }],
      ["student linked to B's parent", P, "post", "/school-admin/students", { firstName: "Hack", classId: a.class, sectionId: a.section, existingParentId: b.parent }],
      ["parent for B's student", P, "post", "/school-admin/parents", { firstName: "Hack", phone: "03001234598", studentId: b.student }],
      ["school notification to B's users", P, "post", "/school-admin/notifications", { title: "Hacked", body: "x", target: { type: "USERS", userIds: [b.student] } }],
      ["school notification to B's class", P, "post", "/school-admin/notifications", { title: "Hacked", body: "x", target: { type: "CLASS", classId: b.class } }],
      ["fee notice to B's student", P, "post", "/school-admin/fee-notices", { studentId: b.student }],
      ["principal message to B's user", P, "post", "/principal/messages", { recipientId: b.teacher, receiverId: b.teacher, content: "x", message: "x" }],
      ["teacher notify B's students", T, "post", "/teacher/notify", { title: "Hacked", body: "x", message: "x", studentIds: [b.student], classId: b.class, sectionId: b.section }],
      ["naming B's tenant in the body", P, "post", "/fee/reminders/send", { tenantId: b.tenant }],
    ];
    const before = await snapshot(B.tenantId);
    const problems: string[] = [];
    for (const [label, actor, method, path, body] of cases) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await (request(app) as any)[method](`${API}${path}`).set({ Authorization: `Bearer ${actor.token}` }).send(body);
      if (res.status < 300) problems.push(`${label}: ${res.status} (accepted)`);
      if (res.status >= 500) problems.push(`${label}: ${res.status}`);
      if (leaked(res.text ?? "")) problems.push(`${label}: leaked B data`);
    }
    expect(problems).toEqual([]);
    const after = await snapshot(B.tenantId);
    for (const table of Object.keys(before)) expect([table, after[table] === before[table]]).toEqual([table, true]);
    // nothing in A now points at B
    const bUserIds = (await prisma.user.findMany({ where: { tenantId: B.tenantId }, select: { id: true } })).map((u) => u.id);
    expect(await prisma.notification.count({ where: { tenantId: A.tenantId, userId: { in: bUserIds } } })).toBe(0);
    expect(await prisma.studentParent.count({ where: { tenantId: A.tenantId, OR: [{ parentId: { in: bUserIds } }, { studentId: { in: bUserIds } }] } })).toBe(0);
    expect(await prisma.conversationMember.count({ where: { tenantId: A.tenantId, userId: { in: bUserIds } } })).toBe(0);
    expect(await prisma.classSchedule.count({ where: { tenantId: A.tenantId, teacherId: { in: bUserIds } } })).toBe(0);
    expect(await prisma.teacherSubject.count({ where: { tenantId: A.tenantId, teacherId: { in: bUserIds } } })).toBe(0);
    expect(await prisma.feeRecord.count({ where: { tenantId: A.tenantId, OR: [{ studentId: { in: bUserIds } }, { feeStructureId: b.feeStructure }] } })).toBe(0);
    expect(await prisma.question.count({ where: { teacherId: { in: bUserIds }, studentId: A.s1.id } })).toBe(0);
    expect(await prisma.reportRequest.count({ where: { tenantId: A.tenantId, OR: [{ teacherId: { in: bUserIds } }, { studentId: { in: bUserIds } }] } })).toBe(0);
  }, 300000);
});
