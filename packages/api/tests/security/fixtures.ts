/**
 * Fixtures for the security suites: a fully populated school (every resource type that has an
 * id), built on the shared people fixtures. Every free-text field carries the school's
 * `marker`, so a test can prove that nothing of one school ever appears in another's response.
 */
import "../setup/env";
import { randomUUID } from "crypto";
import { makeSchool, seedAcademics, School, FUser, prisma, auth } from "../communication.fixtures";
import { seedLibraryCanteen, P2B_TABLES } from "./fixtures.p2b";
import { seedTransportAlumni, P2C_TABLES } from "./fixtures.p2c";
import { seedCashOffice, CASH_TABLES } from "./fixtures.cash";
import { schoolDateKey } from "../../src/modules/academic-common/dates";

export { prisma, auth };
export type { FUser, School };

export interface SeededSchool extends School {
  marker: string;
  ids: Record<string, string>;
}

export async function seedSchool(): Promise<SeededSchool> {
  const sc = await makeSchool();
  const marker = `ZZSECRET${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
  const { tenantId, academicYear } = sc;
  const ac = await seedAcademics(sc);
  await prisma.user.updateMany({ where: { tenantId }, data: { address: `${marker} house` } });
  await prisma.homework.updateMany({ where: { tenantId }, data: { description: `${marker} homework` } });
  await prisma.homeworkSubmission.updateMany({ where: { tenantId }, data: { submissionText: `${marker} submission` } });
  await prisma.result.updateMany({ where: { tenantId }, data: { teacherRemarks: `${marker} remarks` } });
  await prisma.feeRecord.updateMany({ where: { tenantId }, data: { remarks: `${marker} fee` } });
  await prisma.feeStructure.updateMany({ where: { tenantId }, data: { description: `${marker} structure` } });

  const submission = await prisma.homeworkSubmission.findFirstOrThrow({ where: { tenantId, studentId: sc.s1.id } });
  const attendance = await prisma.attendance.findFirstOrThrow({ where: { tenantId, studentId: sc.s1.id } });
  await prisma.attendance.updateMany({ where: { tenantId }, data: { remarks: `${marker} attendance` } });
  const schedule = await prisma.classSchedule.findFirstOrThrow({ where: { tenantId, classId: sc.class1.id } });
  const structure = await prisma.feeStructure.findFirstOrThrow({ where: { tenantId } });

  const announcement = await prisma.announcement.create({ data: { tenantId, postedBy: sc.principal.id, title: `${marker} notice`, content: `${marker} announcement body`, targetAudience: "ALL" } });
  const holiday = await prisma.schoolHoliday.create({ data: { tenantId, name: `${marker} holiday`, startDate: new Date("2031-05-01"), endDate: new Date("2031-05-02"), createdBy: sc.admin.id } });
  const exam = await prisma.exam.create({ data: { tenantId, name: `${marker} exam`, type: "MIDTERM", classId: sc.class1.id, subjectId: sc.math.id, startDate: new Date(), maxMarks: 100, term: "FIRST", academicYear, status: "COMPLETED" } });
  const mark = await prisma.mark.create({ data: { tenantId, studentId: sc.s1.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionA.id, teacherId: sc.mathTeacher.id, examId: exam.id, examType: "MIDTERM", totalMarks: 100, obtainedMarks: 77, percentage: 77, grade: "B", remarks: `${marker} mark`, academicYear } });
  const scheme = await prisma.gradingScheme.create({ data: { tenantId, name: `${marker} scheme`, grades: [{ grade: "A", minPercentage: 50, maxPercentage: 100, gpa: 4 }, { grade: "F", minPercentage: 0, maxPercentage: 49.99, gpa: 0 }], academicYear } });
  const discount = await prisma.feeDiscount.create({ data: { tenantId, studentId: sc.s1.id, feeStructureId: structure.id, amount: 500, reason: `${marker} discount`, category: "NEED_BASED", effectiveDate: new Date() } });
  const payment = await prisma.feePayment.create({ data: { tenantId, feeRecordId: ac.partialRecord.id, studentId: sc.s1.id, amount: 2000, method: "CASH", status: "COMPLETED", receiptNumber: `RCP-${marker}`, paidAt: new Date(), receivedBy: sc.admin.id, remarks: `${marker} payment` } });
  const pendingPayment = await prisma.feePayment.create({ data: { tenantId, feeRecordId: ac.partialRecord.id, studentId: sc.s1.id, amount: 2500, method: "ONLINE", status: "PENDING", gateway: "mock", gatewayRef: `MOCK-${marker}`, initiatedBy: sc.parent1.id, remarks: `${marker} pending` } });
  const installment = await prisma.installment.create({ data: { tenantId, feeRecordId: ac.partialRecord.id, studentId: sc.s1.id, amount: 2500, dueDate: new Date(Date.now() + 5 * 86400000), installmentNumber: 1, remarks: `${marker} installment` } });

  // Private conversation s1's parent ↔ class teacher
  const conversation = await prisma.conversation.create({
    data: { tenantId, type: "DIRECT", lastMessageAt: new Date(), lastMessagePreview: `${marker} preview`, members: { create: [{ tenantId, userId: sc.parent1.id }, { tenantId, userId: sc.classTeacher.id }] } },
  });
  const message = await prisma.message.create({ data: { tenantId, senderId: sc.parent1.id, receiverId: sc.classTeacher.id, conversationId: conversation.id, content: `${marker} private message` } });

  // Private (unshared) question s1 → math teacher
  const question = await prisma.question.create({ data: { tenantId, studentId: sc.s1.id, teacherId: sc.mathTeacher.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionA.id, title: `${marker} q`, content: `${marker} private question`, status: "ANSWERED", answer: `${marker} answer`, answeredAt: new Date() } });

  const reportRequest = await prisma.reportRequest.create({ data: { tenantId, parentId: sc.parent1.id, studentId: sc.s1.id, teacherId: sc.classTeacher.id, status: "COMPLETED", completedAt: new Date(), reportType: "PROGRESS", teacherRemarks: `${marker} report remarks`, parentNote: `${marker} note`, behaviourRating: 4, academicYear } });
  const pendingReport = await prisma.reportRequest.create({ data: { tenantId, parentId: sc.parent1.id, studentId: sc.s1.id, teacherId: sc.classTeacher.id, status: "PENDING", reportType: "ATTENDANCE", parentNote: `${marker} pending note`, academicYear } });

  const notification = await prisma.notification.create({ data: { tenantId, userId: sc.s1.id, title: `${marker} n`, body: `${marker} notification`, type: "MESSAGE" } });
  const deviceToken = await prisma.deviceToken.create({ data: { tenantId, userId: sc.s1.id, token: `tok-${marker}`, platform: "android" } });
  const alert = await prisma.attendanceAlert.create({ data: { tenantId, studentId: sc.s1.id, consecutiveDays: 3, startDate: new Date(Date.now() - 3 * 86400000) } });
  const teacherSubject = await prisma.teacherSubject.findFirstOrThrow({ where: { tenantId, teacherId: sc.mathTeacher.id } });
  const p2b = await seedLibraryCanteen(sc, marker); // library + canteen (P2-B)
  const p2c = await seedTransportAlumni(sc, marker); // transport + alumni (P2-C)
  const cash = await seedCashOffice(sc, marker, payment.id); // cash office: cashier, closed drawer, waiting reversal
  // Phase 2 (P2-A): a live class (with attendance) and a PTM day with one booked slot
  const liveClass = await prisma.liveClass.create({ data: { tenantId, teacherId: sc.mathTeacher.id, classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: `${marker} live`, description: `${marker} live class`, startAt: new Date(Date.now() + 3600000), endAt: new Date(Date.now() + 7200000), roomName: `Room${marker}` } });
  await prisma.liveClassAttendance.create({ data: { tenantId, liveClassId: liveClass.id, studentId: sc.s1.id, status: "PRESENT" } });
  const ptmEvent = await prisma.ptmEvent.create({ data: { tenantId, title: `${marker} PTM`, date: new Date(Date.UTC(2030, 0, 15)), createdBy: sc.principal.id } });
  const ptmSlot = await prisma.ptmSlot.create({ data: { tenantId, eventId: ptmEvent.id, teacherId: sc.classTeacher.id, startAt: new Date(Date.now() + 3 * 86400000), endAt: new Date(Date.now() + 3 * 86400000 + 900000), createdBy: sc.principal.id } });
  const ptmBooking = await prisma.ptmBooking.create({ data: { tenantId, slotId: ptmSlot.id, eventId: ptmEvent.id, teacherId: sc.classTeacher.id, parentId: sc.parent1.id, studentId: sc.s1.id, agenda: `${marker} agenda`, teacherNotes: `${marker} notes`, activeSlotKey: ptmSlot.id, activeChildKey: `${ptmEvent.id}:${sc.s1.id}:${sc.classTeacher.id}` } });
  // Billing + AI (wave 4/6): a pending Acadivo plan payment, an offline one, a plan, a Student AI plan, usage and an AI call.
  const basicPlan = await prisma.platformPlan.findFirst({ where: { tier: "BASIC" } }) ?? (await prisma.platformPlan.create({ data: { name: `Basic ${marker}`, tier: "BASIC", priceMonthly: 2999, priceYearly: 29990, maxStudents: 1000, maxTeachers: 100, maxStorageMb: 1000, smsQuotaMonthly: 0, maxUsersPerSchool: 1100, features: [] } }));
  const schoolSubscription = await prisma.schoolSubscription.create({ data: { tenantId, planId: basicPlan.id, status: "ACTIVE", startDate: new Date(), endDate: new Date(Date.now() + 30 * 86400000), paymentReference: `REF-${marker}` } });
  const billingPayment = await prisma.billingPayment.create({ data: { tenantId, payerId: sc.principal.id, kind: "INSTITUTION", tier: "BASIC", amount: 2999, status: "PENDING", gateway: "mock", gatewayRef: `gw-${marker}` } });
  await prisma.billingPayment.create({ data: { tenantId, payerId: sc.principal.id, kind: "STUDENT_AI", studentId: sc.s1.id, amount: 199, status: "COMPLETED", gateway: "OFFLINE", method: "JAZZCASH", reference: `TID-${marker}`, note: `${marker} receipt`, paidAt: new Date() } });
  const studentAi = await prisma.studentAiSubscription.create({ data: { tenantId, studentId: sc.s1.id, periodStart: new Date(), periodEnd: new Date(Date.now() + 30 * 86400000) } });
  await prisma.studentAiDailyUsage.create({ data: { tenantId, studentId: sc.s1.id, day: schoolDateKey(), checks: 3 } });
  await prisma.aiUsage.create({ data: { tenantId, month: new Date().toISOString().slice(0, 7), scope: "TEACHER", requests: 2, inputTokens: 100, outputTokens: 200 } });
  await prisma.aiInteraction.create({ data: { tenantId, userId: sc.s1.id, questionId: question.id, kind: "STUDENT_VERIFY", status: "OK", tier: "STUDENT", provider: "MOCK", model: "mock", input: `${marker} prompt`, output: `${marker} output`, verdict: "CORRECT", result: { explanation: `${marker} explanation`, keyPoints: [], disclaimer: "x" } } });

  return {
    ...sc,
    marker,
    ids: {
      ...p2b,
      ...p2c,
      ...cash,
      tenant: tenantId,
      principal: sc.principal.id, admin: sc.admin.id, teacher: sc.classTeacher.id, mathTeacher: sc.mathTeacher.id,
      student: sc.s1.id, student2: sc.s2.id, parent: sc.parent1.id, parent2: sc.parent2.id,
      class: sc.class1.id, section: sc.sectionA.id, subject: sc.math.id, teacherSubject: teacherSubject.id,
      announcement: announcement.id, holiday: holiday.id, homework: ac.hwDone.id, homeworkOpen: ac.hwOpen.id, submission: submission.id,
      attendance: attendance.id, alert: alert.id, schedule: schedule.id, exam: exam.id, mark: mark.id,
      result: ac.published.id, draftResult: ac.unpublished.id, result2: ac.s2Result.id,
      feeStructure: structure.id, feeRecord: ac.partialRecord.id, paidRecord: ac.paidRecord.id,
      payment: payment.id, pendingPayment: pendingPayment.id, installment: installment.id, discount: discount.id,
      scheme: scheme.id, conversation: conversation.id, message: message.id, question: question.id,
      reportRequest: reportRequest.id, pendingReport: pendingReport.id, notification: notification.id, deviceToken: deviceToken.id,
      liveClass: liveClass.id, ptmEvent: ptmEvent.id, ptmSlot: ptmSlot.id, ptmBooking: ptmBooking.id,
      billingPayment: billingPayment.id, schoolSubscription: schoolSubscription.id, studentAi: studentAi.id,
    },
  };
}

/**
 * Stable picture of everything a school owns (soft-deleted rows included) — used to prove a
 * foreign user changed nothing. Table names are a fixed list (no user input).
 */
const TENANT_TABLES = ["User", "Teacher", "Student", "Parent", "StudentParent", "Class", "Section", "Subject", "TeacherSubject", "ClassSchedule", "Attendance", "AttendanceAlert", "Homework", "HomeworkSubmission", "Exam", "Mark", "Result", "ResultDetail", "ReportRequest", "Question", "Conversation", "ConversationMember", "Message", "Notification", "Announcement", "FeeStructure", "FeeRecord", "Installment", "FeeDiscount", "FeePayment", "GradingScheme", "DeviceToken", "LiveClass", "LiveClassAttendance", "PtmEvent", "PtmSlot", "PtmBooking", "SchoolSubscription", "BillingPayment", "StudentAiSubscription", "StudentAiDailyUsage", "AiUsage", "AiInteraction", ...P2B_TABLES, ...P2C_TABLES, ...CASH_TABLES];

export async function snapshot(tenantId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
  for (const table of TENANT_TABLES) {
    const rows = await prisma.$queryRawUnsafe<Array<{ j: string }>>(`SELECT row_to_json(t)::text AS j FROM "${table}" t WHERE "tenantId" = $1 ORDER BY 1`, tenantId);
    out[table] = `${rows.length} rows ${rows.map((r) => r.j).join("\n")}`;
  }
  out.Tenant = json(await prisma.$queryRawUnsafe(`SELECT row_to_json(t)::text AS j FROM "Tenant" t WHERE id = $1`, tenantId));
  return out;
}
