// ═══════════════════════════════════════════════
// Homework Service — teacher posts homework/assignments, students submit
// online (text + files), late flag (kept after grading), teacher grades with
// marks + feedback, parents see whether their child submitted.
// ═══════════════════════════════════════════════

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  assertClassSection,
  assertStudentAccess,
  assertSubject,
  fullName,
  getParentUserIds,
  getSectionStudentIds,
  getTeacherSections,
  isStaff,
  scopedStudentIds,
  sectionIdsOf,
  teachesSection,
  teachesSubject,
} from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { parseDeadline } from "../academic-common/dates";

export interface Attachment {
  url: string;
  name?: string;
  mimeType?: string;
  size?: number;
}

export interface CreateHomeworkInput {
  classId: string;
  sectionId: string;
  subjectId: string;
  title: string;
  description: string;
  attachments?: Attachment[];
  dueDate: string;
  maxMarks?: number | null;
}

export type UpdateHomeworkInput = Partial<Omit<CreateHomeworkInput, "classId" | "sectionId" | "subjectId">> & { status?: "ACTIVE" | "CLOSED" };

const homeworkInclude = {
  teacher: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } },
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
  subject: { select: { id: true, name: true, code: true } },
} satisfies Prisma.HomeworkInclude;

/** Submission view state for one student. */
export function submissionState(hw: { dueDate: Date }, sub?: { status: string; isLate: boolean; submittedAt: Date | null } | null) {
  if (sub && sub.submittedAt) {
    if (sub.status === "GRADED") return sub.isLate ? "GRADED_LATE" : "GRADED";
    return sub.isLate ? "SUBMITTED_LATE" : "SUBMITTED";
  }
  return hw.dueDate.getTime() < Date.now() ? "MISSING" : "PENDING";
}

async function loadHomework(actor: Actor, id: string) {
  const hw = await prisma.homework.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: homeworkInclude });
  if (!hw) throw ApiError.notFound("Homework not found", "HOMEWORK_NOT_FOUND");
  return hw;
}

/** May the actor see this homework at all? Returns the student ids (for parents) whose view applies. */
async function assertCanView(actor: Actor, hw: { teacherId: string; classId: string; sectionId: string }): Promise<string[]> {
  switch (actor.role) {
    case "TEACHER": {
      if (hw.teacherId === actor.userId) return [];
      const sections = await getTeacherSections(actor.tenantId, actor.userId);
      if (!teachesSection(sections, hw.classId, hw.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
      return [];
    }
    case "STUDENT": {
      const st = await prisma.student.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId }, select: { sectionId: true } });
      if (!st || st.sectionId !== hw.sectionId) throw ApiError.forbidden("This homework is not for your class", "NOT_OWNER");
      return [actor.userId];
    }
    case "PARENT": {
      const children = (await scopedStudentIds(actor)) ?? [];
      const inSection = await prisma.student.findMany({
        where: { tenantId: actor.tenantId, userId: { in: children }, sectionId: hw.sectionId },
        select: { userId: true },
      });
      if (inSection.length === 0) throw ApiError.forbidden("This homework is not for your child's class", "NOT_OWNER");
      return inSection.map((s) => s.userId);
    }
    default:
      return [];
  }
}

/** Teacher who posted it, or school staff. */
async function assertCanManage(actor: Actor, hw: { teacherId: string }) {
  if (isStaff(actor)) return;
  if (actor.role === "TEACHER" && hw.teacherId === actor.userId) return;
  throw ApiError.forbidden("Only the teacher who posted this homework (or school staff) can do this", "NOT_OWNER");
}

/** Teacher who posted it, any teacher of that subject in that section, or school staff. */
async function assertCanGrade(actor: Actor, hw: { teacherId: string; classId: string; sectionId: string; subjectId: string }) {
  if (isStaff(actor)) return;
  if (actor.role !== "TEACHER") throw ApiError.forbidden("Only teachers can grade homework", "RBAC_FORBIDDEN");
  if (hw.teacherId === actor.userId) return;
  const sections = await getTeacherSections(actor.tenantId, actor.userId);
  if (!teachesSubject(sections, hw.classId, hw.sectionId, hw.subjectId)) throw ApiError.forbidden("You do not teach this subject in this class", "NOT_ASSIGNED");
}

// ── Create / update / delete ──

export async function createHomework(actor: Actor, input: CreateHomeworkInput) {
  if (actor.role !== "TEACHER") throw ApiError.forbidden("Only teachers can post homework", "RBAC_FORBIDDEN");
  await assertClassSection(actor.tenantId, input.classId, input.sectionId);
  await assertSubject(actor.tenantId, input.subjectId);
  const sections = await getTeacherSections(actor.tenantId, actor.userId);
  const isClassTeacher = sections.some((s) => s.isClassTeacher && s.sectionId === input.sectionId);
  if (!isClassTeacher && !teachesSubject(sections, input.classId, input.sectionId, input.subjectId)) {
    throw ApiError.forbidden("You can only post homework for subjects you teach in your assigned classes", "NOT_ASSIGNED");
  }
  const dueDate = parseDeadline(input.dueDate); // a bare date = end of that school day
  if (dueDate.getTime() <= Date.now()) throw ApiError.badRequest("Deadline must be in the future", "INVALID_DEADLINE");

  const hw = await prisma.homework.create({
    data: {
      tenantId: actor.tenantId,
      teacherId: actor.userId,
      classId: input.classId,
      sectionId: input.sectionId,
      subjectId: input.subjectId,
      title: input.title,
      description: input.description,
      attachments: (input.attachments ?? []) as unknown as Prisma.InputJsonValue,
      dueDate,
      maxMarks: input.maxMarks ?? null,
      status: "ACTIVE",
      createdBy: actor.userId,
    },
    include: homeworkInclude,
  });

  const studentIds = await getSectionStudentIds(actor.tenantId, input.classId, input.sectionId);
  const parentIds = await getParentUserIds(actor.tenantId, studentIds);
  const due = dueDate.toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
  const notified = await academicNotify({
    tenantId: actor.tenantId,
    userIds: [...studentIds, ...parentIds],
    title: `New homework: ${hw.subject.name}`,
    body: `${hw.title} — due ${due}`,
    type: "HOMEWORK",
    senderId: actor.userId,
    data: { kind: "homework", homeworkId: hw.id, classId: hw.classId, sectionId: hw.sectionId },
  });
  return { ...hw, notified };
}

export async function updateHomework(actor: Actor, id: string, input: UpdateHomeworkInput) {
  const hw = await loadHomework(actor, id);
  await assertCanManage(actor, hw);
  if (input.maxMarks !== undefined && input.maxMarks !== null) {
    const over = await prisma.homeworkSubmission.count({ where: { homeworkId: id, marks: { gt: input.maxMarks } } });
    if (over) throw ApiError.badRequest("Some graded submissions already exceed the new max marks", "MAX_MARKS_TOO_LOW");
  }
  const data: Prisma.HomeworkUncheckedUpdateInput = { updatedBy: actor.userId };
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.attachments !== undefined) data.attachments = input.attachments as unknown as Prisma.InputJsonValue;
  if (input.maxMarks !== undefined) data.maxMarks = input.maxMarks;
  if (input.status !== undefined) data.status = input.status;
  let dueChanged = false;
  if (input.dueDate !== undefined) {
    const d = parseDeadline(input.dueDate);
    dueChanged = d.getTime() !== hw.dueDate.getTime();
    data.dueDate = d;
  }
  const updated = await prisma.homework.update({ where: { id }, data, include: homeworkInclude });
  if (dueChanged) {
    const studentIds = await getSectionStudentIds(actor.tenantId, hw.classId, hw.sectionId);
    const parentIds = await getParentUserIds(actor.tenantId, studentIds);
    const due = updated.dueDate.toLocaleString("en-PK", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" });
    await academicNotify({
      tenantId: actor.tenantId,
      userIds: [...studentIds, ...parentIds],
      title: `Homework deadline changed: ${hw.subject.name}`,
      body: `${updated.title} — now due ${due}`,
      type: "HOMEWORK",
      senderId: actor.userId,
      data: { kind: "homework", homeworkId: id },
    });
  }
  return updated;
}

export async function deleteHomework(actor: Actor, id: string) {
  const hw = await loadHomework(actor, id);
  await assertCanManage(actor, hw);
  await prisma.homework.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date(), isActive: false, status: "ARCHIVED", updatedBy: actor.userId },
  });
  return { id, deleted: true };
}

// ── Listing ──

export interface ListHomeworkFilters {
  classId?: string;
  sectionId?: string;
  subjectId?: string;
  studentId?: string;
  status?: "upcoming" | "past" | "all";
  page: number;
  limit: number;
}

export async function listHomework(actor: Actor, f: ListHomeworkFilters) {
  const where: Prisma.HomeworkWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.classId) where.classId = f.classId;
  if (f.sectionId) where.sectionId = f.sectionId;
  if (f.subjectId) where.subjectId = f.subjectId;
  if (f.status === "upcoming") where.dueDate = { gte: new Date() };
  if (f.status === "past") where.dueDate = { lt: new Date() };

  let viewerStudentIds: string[] = [];
  if (actor.role === "TEACHER") {
    const allowed = sectionIdsOf(await getTeacherSections(actor.tenantId, actor.userId));
    if (f.sectionId && !allowed.includes(f.sectionId)) {
      where.teacherId = actor.userId; // may still see own homework for a section they no longer teach
    } else {
      where.OR = [{ teacherId: actor.userId }, { sectionId: { in: allowed } }];
    }
  } else if (actor.role === "STUDENT" || actor.role === "PARENT") {
    viewerStudentIds = (await scopedStudentIds(actor, f.studentId)) ?? [];
    const students = await prisma.student.findMany({
      where: { tenantId: actor.tenantId, userId: { in: viewerStudentIds } },
      select: { sectionId: true },
    });
    where.sectionId = { in: [...new Set(students.map((s) => s.sectionId))] };
    where.status = { not: "ARCHIVED" };
  } else if (f.studentId) {
    const st = await assertStudentAccess(actor, f.studentId);
    where.sectionId = st.sectionId;
    viewerStudentIds = [f.studentId];
  }

  const [items, total] = await Promise.all([
    prisma.homework.findMany({
      where,
      include: {
        ...homeworkInclude,
        _count: { select: { submissions: { where: { submittedAt: { not: null } } } } },
        ...(viewerStudentIds.length
          ? { submissions: { where: { studentId: { in: viewerStudentIds } }, select: { id: true, studentId: true, status: true, isLate: true, submittedAt: true, marks: true, feedback: true, gradedAt: true } } }
          : {}),
      },
      orderBy: { dueDate: "desc" },
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.homework.count({ where }),
  ]);

  const studentSection = viewerStudentIds.length
    ? new Map((await prisma.student.findMany({ where: { userId: { in: viewerStudentIds } }, select: { userId: true, sectionId: true } })).map((s) => [s.userId, s.sectionId]))
    : new Map<string, string>();

  const out = items.map((hw: any) => {
    const { submissions, _count, ...rest } = hw;
    const base = { ...rest, submittedCount: _count?.submissions ?? 0, isOverdue: hw.dueDate.getTime() < Date.now() };
    if (!viewerStudentIds.length) return base;
    const forStudents = viewerStudentIds
      .filter((sid) => studentSection.get(sid) === hw.sectionId)
      .map((sid) => {
        const sub = (submissions as any[] | undefined)?.find((s) => s.studentId === sid) ?? null;
        return { studentId: sid, state: submissionState(hw, sub), submission: sub };
      });
    if (actor.role === "STUDENT") return { ...base, mySubmission: forStudents[0]?.submission ?? null, state: forStudents[0]?.state };
    return { ...base, children: forStudents };
  });
  return { items: out, total };
}

export async function getHomework(actor: Actor, id: string) {
  const hw = await loadHomework(actor, id);
  const viewerStudentIds = await assertCanView(actor, hw);
  const result: any = { ...hw, isOverdue: hw.dueDate.getTime() < Date.now() };
  if (viewerStudentIds.length) {
    const subs = await prisma.homeworkSubmission.findMany({ where: { homeworkId: id, studentId: { in: viewerStudentIds } } });
    const views = viewerStudentIds.map((sid) => {
      const sub = subs.find((s) => s.studentId === sid) ?? null;
      return { studentId: sid, state: submissionState(hw, sub), submission: sub };
    });
    if (actor.role === "STUDENT") {
      result.mySubmission = views[0].submission;
      result.state = views[0].state;
    } else result.children = views;
  } else {
    const [total, submitted, late, graded] = await Promise.all([
      prisma.student.count({ where: { tenantId: actor.tenantId, sectionId: hw.sectionId, status: "ACTIVE" } }),
      prisma.homeworkSubmission.count({ where: { homeworkId: id, submittedAt: { not: null } } }),
      prisma.homeworkSubmission.count({ where: { homeworkId: id, isLate: true } }),
      prisma.homeworkSubmission.count({ where: { homeworkId: id, status: "GRADED" } }),
    ]);
    result.stats = { students: total, submitted, late, graded, notSubmitted: Math.max(0, total - submitted) };
  }
  return result;
}

// ── Submissions ──

export async function submitHomework(actor: Actor, id: string, input: { submissionText?: string; attachments?: Attachment[] }) {
  if (actor.role !== "STUDENT") throw ApiError.forbidden("Only students can submit homework", "RBAC_FORBIDDEN");
  const hw = await loadHomework(actor, id);
  await assertCanView(actor, hw);
  if (hw.status === "CLOSED" || hw.status === "ARCHIVED" || !hw.isActive) {
    throw ApiError.badRequest("This homework is closed for submissions", "HOMEWORK_CLOSED");
  }
  const existing = await prisma.homeworkSubmission.findFirst({ where: { homeworkId: id, studentId: actor.userId } });
  if (existing?.status === "GRADED") throw ApiError.conflict("This submission has already been graded", "ALREADY_GRADED");

  const now = new Date();
  const isLate = now.getTime() > hw.dueDate.getTime();
  const data = {
    submissionText: input.submissionText ?? null,
    attachments: (input.attachments ?? []) as unknown as Prisma.InputJsonValue,
    submittedAt: now,
    isLate,
    status: (isLate ? "LATE" : "SUBMITTED") as "LATE" | "SUBMITTED",
    updatedBy: actor.userId,
  };
  const submission = existing
    ? await prisma.homeworkSubmission.update({ where: { id: existing.id }, data })
    : await prisma.homeworkSubmission.create({
        data: { ...data, tenantId: actor.tenantId, homeworkId: id, studentId: actor.userId, createdBy: actor.userId },
      });
  return { ...submission, resubmitted: !!existing };
}

/** Every student of the section with their submission (or NOT_SUBMITTED). */
export async function listSubmissions(actor: Actor, id: string) {
  const hw = await loadHomework(actor, id);
  if (actor.role === "STUDENT" || actor.role === "PARENT") throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  await assertCanView(actor, hw);
  const [students, subs] = await Promise.all([
    prisma.student.findMany({
      where: { tenantId: actor.tenantId, sectionId: hw.sectionId, status: "ACTIVE" },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true, avatar: true } } },
      orderBy: { rollNumber: "asc" },
    }),
    prisma.homeworkSubmission.findMany({ where: { homeworkId: id } }),
  ]);
  const byStudent = new Map(subs.map((s) => [s.studentId, s]));
  const rows = students.map((s) => {
    const sub = byStudent.get(s.userId) ?? null;
    return {
      studentId: s.userId,
      rollNumber: s.rollNumber,
      name: fullName(s.user),
      uniqueId: s.user.uniqueId,
      avatar: s.user.avatar,
      state: submissionState(hw, sub),
      submission: sub,
    };
  });
  return {
    homework: { id: hw.id, title: hw.title, dueDate: hw.dueDate, maxMarks: hw.maxMarks, subject: hw.subject, class: hw.class, section: hw.section },
    summary: {
      students: rows.length,
      submitted: rows.filter((r) => r.submission?.submittedAt).length,
      late: rows.filter((r) => r.submission?.isLate).length,
      graded: rows.filter((r) => r.submission?.status === "GRADED").length,
      missing: rows.filter((r) => r.state === "MISSING").length,
    },
    submissions: rows,
  };
}

export async function gradeSubmission(actor: Actor, submissionId: string, input: { marks?: number | null; feedback?: string | null }) {
  const sub = await prisma.homeworkSubmission.findFirst({ where: { id: submissionId, tenantId: actor.tenantId, isDeleted: false } });
  if (!sub) throw ApiError.notFound("Submission not found", "SUBMISSION_NOT_FOUND");
  const hw = await loadHomework(actor, sub.homeworkId);
  await assertCanGrade(actor, hw);
  if (!sub.submittedAt) throw ApiError.badRequest("Nothing has been submitted yet", "NOT_SUBMITTED");
  if (input.marks != null && hw.maxMarks != null && input.marks > hw.maxMarks) {
    throw ApiError.badRequest(`Marks cannot exceed ${hw.maxMarks}`, "MARKS_EXCEED_MAX");
  }
  const graded = await prisma.homeworkSubmission.update({
    where: { id: submissionId },
    data: {
      marks: input.marks ?? null,
      feedback: input.feedback ?? null,
      status: "GRADED", // late flag lives in isLate and is NOT overwritten
      gradedBy: actor.userId,
      gradedAt: new Date(),
      updatedBy: actor.userId,
    },
  });
  const parentIds = await getParentUserIds(actor.tenantId, [sub.studentId]);
  const marksText = input.marks != null ? ` — ${input.marks}${hw.maxMarks != null ? `/${hw.maxMarks}` : ""}` : "";
  await academicNotify({
    tenantId: actor.tenantId,
    userIds: [sub.studentId, ...parentIds],
    title: `Homework checked: ${hw.subject.name}`,
    body: `${hw.title}${marksText}${input.feedback ? `. Feedback: ${input.feedback.slice(0, 120)}` : ""}`,
    type: "HOMEWORK",
    senderId: actor.userId,
    data: { kind: "homework-graded", homeworkId: hw.id, submissionId, studentId: sub.studentId },
  });
  return graded;
}

/** Legacy body form: PUT /homework/:id/grade { submissionId | studentId, marks, feedback } */
export async function gradeByHomework(actor: Actor, homeworkId: string, input: { submissionId?: string; studentId?: string; marks?: number | null; feedback?: string | null }) {
  const sub = await prisma.homeworkSubmission.findFirst({
    where: {
      tenantId: actor.tenantId,
      homeworkId,
      ...(input.submissionId ? { id: input.submissionId } : { studentId: input.studentId }),
    },
    select: { id: true },
  });
  if (!sub) throw ApiError.notFound("Submission not found", "SUBMISSION_NOT_FOUND");
  return gradeSubmission(actor, sub.id, input);
}

/** Homework of one student's section with that student's status (parent / teacher / staff view). */
export async function getStudentHomework(actor: Actor, studentId: string, f: { status?: "upcoming" | "past" | "all"; page: number; limit: number }) {
  const st = await assertStudentAccess(actor, studentId);
  const where: Prisma.HomeworkWhereInput = { tenantId: actor.tenantId, isDeleted: false, sectionId: st.sectionId, status: { not: "ARCHIVED" } };
  if (f.status === "upcoming") where.dueDate = { gte: new Date() };
  if (f.status === "past") where.dueDate = { lt: new Date() };
  const [items, total] = await Promise.all([
    prisma.homework.findMany({
      where,
      include: { ...homeworkInclude, submissions: { where: { studentId } } },
      orderBy: { dueDate: "desc" },
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.homework.count({ where }),
  ]);
  const rows = items.map(({ submissions, ...hw }) => {
    const sub = submissions[0] ?? null;
    return { ...hw, state: submissionState(hw, sub), submission: sub };
  });
  const summary = {
    total,
    submitted: rows.filter((r) => r.submission?.submittedAt).length,
    late: rows.filter((r) => r.submission?.isLate).length,
    missing: rows.filter((r) => r.state === "MISSING").length,
    pending: rows.filter((r) => r.state === "PENDING").length,
  };
  return { items: rows, total, summary };
}
