// ─────────────────────────────────────────────
// Q&A service — a student asks one of their teachers; the teacher answers
// and may share the question + answer with the whole class. The class feed
// contains ONLY shared, answered questions of that class (no private leaks).
// ─────────────────────────────────────────────

import { Prisma, QuestionStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  PageQuery,
  assertParentOwnsChild,
  getStudentProfile,
  getStudentTeachers,
  getTeacherScopes,
  scopeCovers,
  teacherTeachesStudent,
  userBrief,
} from "../communication/access";
import { notifyUsers } from "../communication/notify.adapter";
import { tpl } from "../../i18n/notificationTemplates";
import type { Attachment } from "../communication/communication.service";

const STAFF = ["PRINCIPAL", "ADMIN"];

const questionInclude = {
  student: { select: userBrief },
  teacher: { select: userBrief },
  subject: { select: { id: true, name: true, code: true } },
  class: { select: { id: true, name: true, grade: true } },
  section: { select: { id: true, name: true } },
} satisfies Prisma.QuestionInclude;

type QuestionRow = Prisma.QuestionGetPayload<{ include: typeof questionInclude }>;

function excerpt(s: string, n = 140) {
  return s.length > n ? `${s.slice(0, n - 3)}...` : s;
}

/**
 * Students/parents see shared questions anonymously; the asker always sees their own, and a
 * parent sees their own child's questions (`guardian`, checked by the caller).
 */
function present(q: QuestionRow, actor: Actor, guardian = false) {
  const privileged = actor.role === "TEACHER" || STAFF.includes(actor.role) || q.studentId === actor.userId || guardian;
  return {
    ...q,
    // Shared answers are anonymous for classmates/parents: hide who asked (name and id).
    studentId: privileged ? q.studentId : null,
    student: privileged ? q.student : null,
    isMine: q.studentId === actor.userId,
  };
}

export async function myTeachers(actor: Actor) {
  return getStudentTeachers(actor.userId, actor.tenantId);
}

export async function ask(
  actor: Actor,
  input: { teacherId: string; subjectId?: string; title?: string; content: string; attachments?: Attachment[] }
) {
  const student = await getStudentProfile(actor.userId, actor.tenantId);
  const teacher = await prisma.user.findFirst({
    where: { id: input.teacherId, tenantId: actor.tenantId, role: "TEACHER", isActive: true, isDeleted: false },
    select: { id: true },
  });
  if (!teacher) throw ApiError.notFound("Teacher not found in your school", "TEACHER_NOT_FOUND");
  if (!(await teacherTeachesStudent(input.teacherId, actor.userId, actor.tenantId))) {
    throw ApiError.forbidden("You can only ask questions to your own teachers", "NOT_YOUR_TEACHER");
  }
  if (input.subjectId) {
    const subject = await prisma.subject.findFirst({
      where: { id: input.subjectId, tenantId: actor.tenantId, isDeleted: false },
      select: { id: true },
    });
    if (!subject) throw ApiError.badRequest("Subject not found", "SUBJECT_NOT_FOUND");
  }

  const q = await prisma.question.create({
    data: {
      tenantId: actor.tenantId,
      studentId: actor.userId,
      teacherId: input.teacherId,
      subjectId: input.subjectId ?? null,
      classId: student.classId,
      sectionId: student.sectionId,
      title: input.title ?? null,
      content: input.content,
      attachments: input.attachments?.length ? (input.attachments as unknown as Prisma.InputJsonValue) : undefined,
    },
    include: questionInclude,
  });

  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: [input.teacherId],
    template: tpl("qa.newQuestion", { student: `${student.user.firstName} ${student.user.lastName}`.trim(), excerpt: excerpt(input.title ?? input.content) }),
    type: "MESSAGE",
    senderId: actor.userId,
    data: { kind: "QA_QUESTION", questionId: q.id },
  });
  return present(q, actor);
}

export async function list(
  actor: Actor,
  opts: { status?: QuestionStatus; subjectId?: string; classId?: string; teacherId?: string; studentId?: string; search?: string },
  page: PageQuery
) {
  const where: Prisma.QuestionWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  let guardian = false;
  if (actor.role === "STUDENT") where.studentId = actor.userId;
  else if (actor.role === "PARENT") {
    // Plan: parents follow their child's activity. Read-only, and only their own child's questions.
    if (!opts.studentId) throw ApiError.badRequest("studentId is required", "STUDENT_REQUIRED");
    await assertParentOwnsChild(actor.userId, opts.studentId, actor.tenantId);
    where.studentId = opts.studentId;
    guardian = true;
  } else if (actor.role === "TEACHER") where.teacherId = actor.userId;
  else if (STAFF.includes(actor.role)) {
    if (opts.teacherId) where.teacherId = opts.teacherId;
  } else throw ApiError.forbidden("Q&A is not available for this role", "QA_FORBIDDEN");

  if (opts.status) where.status = opts.status;
  if (opts.subjectId) where.subjectId = opts.subjectId;
  if (opts.classId) where.classId = opts.classId;
  if (opts.search) {
    where.OR = [
      { title: { contains: opts.search, mode: "insensitive" } },
      { content: { contains: opts.search, mode: "insensitive" } },
    ];
  }
  const [rows, total] = await Promise.all([
    prisma.question.findMany({
      where,
      include: questionInclude,
      // Teachers see unanswered first; everyone else newest first.
      orderBy: actor.role === "TEACHER" ? [{ status: "asc" }, { createdAt: "desc" }] : [{ createdAt: "desc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.question.count({ where }),
  ]);
  return { items: rows.map((r) => present(r, actor, guardian)), total };
}

/** A parent of the student who asked (read-only access to the child's own questions). */
async function isGuardianOf(actor: Actor, studentId: string): Promise<boolean> {
  if (actor.role !== "PARENT") return false;
  const n = await prisma.studentParent.count({ where: { parentId: actor.userId, studentId, tenantId: actor.tenantId, isDeleted: false } });
  return n > 0;
}

async function load(actor: Actor, id: string) {
  const q = await prisma.question.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: questionInclude });
  if (!q) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  return q;
}

async function canView(actor: Actor, q: QuestionRow): Promise<boolean> {
  if (q.studentId === actor.userId || q.teacherId === actor.userId || STAFF.includes(actor.role)) return true;
  if (!q.isSharedWithClass || q.status !== "ANSWERED") return false;
  if (actor.role === "STUDENT") {
    const s = await prisma.student.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId }, select: { classId: true, sectionId: true } });
    return !!s && s.classId === q.classId && s.sectionId === q.sectionId;
  }
  if (actor.role === "TEACHER") {
    return scopeCovers(await getTeacherScopes(actor.userId, actor.tenantId), q.classId, q.sectionId);
  }
  if (actor.role === "PARENT") {
    const n = await prisma.studentParent.count({
      where: { parentId: actor.userId, tenantId: actor.tenantId, isDeleted: false, student: { classId: q.classId, sectionId: q.sectionId } },
    });
    return n > 0;
  }
  return false;
}

export async function get(actor: Actor, id: string) {
  const q = await load(actor, id);
  const guardian = await isGuardianOf(actor, q.studentId);
  if (!guardian && !(await canView(actor, q))) throw ApiError.notFound("Question not found", "QUESTION_NOT_FOUND");
  return present(q, actor, guardian);
}

async function notifyClassOfShare(actor: Actor, q: QuestionRow) {
  const classmates = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, classId: q.classId, sectionId: q.sectionId, isDeleted: false, status: "ACTIVE", userId: { not: q.studentId } },
    select: { userId: true },
  });
  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: classmates.map((c) => c.userId),
    template: tpl("qa.sharedWithClass", { subject: q.subject?.name ?? null, excerpt: excerpt(q.title ?? q.content) }),
    type: "MESSAGE",
    senderId: actor.userId,
    data: { kind: "QA_SHARED", questionId: q.id },
  });
}

export async function answer(actor: Actor, id: string, input: { answer: string; attachments?: Attachment[]; shareWithClass?: boolean; aiAssisted?: boolean }) {
  const q = await load(actor, id);
  if (q.teacherId !== actor.userId) throw ApiError.forbidden("This question was not asked to you", "NOT_YOUR_QUESTION");
  if (q.status === "CLOSED") throw ApiError.badRequest("This question is closed", "QUESTION_CLOSED");
  const firstAnswer = q.status === "OPEN";
  const share = input.shareWithClass ?? q.isSharedWithClass;
  const now = new Date();

  const updated = await prisma.question.update({
    where: { id },
    data: {
      answer: input.answer,
      answerAttachments: input.attachments?.length ? (input.attachments as unknown as Prisma.InputJsonValue) : undefined,
      answeredAt: now,
      aiAssisted: input.aiAssisted ?? false,
      status: "ANSWERED",
      isSharedWithClass: share,
      sharedAt: share ? q.sharedAt ?? now : null,
    },
    include: questionInclude,
  });

  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: [q.studentId],
    template: tpl("qa.answered", { first: !!firstAnswer, excerpt: excerpt(input.answer) }),
    type: "MESSAGE",
    senderId: actor.userId,
    data: { kind: "QA_ANSWERED", questionId: id },
  });
  if (share && !q.isSharedWithClass) await notifyClassOfShare(actor, updated);
  return present(updated, actor);
}

export async function share(actor: Actor, id: string, shared: boolean) {
  const q = await load(actor, id);
  if (q.teacherId !== actor.userId) throw ApiError.forbidden("This question was not asked to you", "NOT_YOUR_QUESTION");
  if (shared && q.status !== "ANSWERED") throw ApiError.badRequest("Answer the question before sharing it with the class", "NOT_ANSWERED");
  const updated = await prisma.question.update({
    where: { id },
    data: { isSharedWithClass: shared, sharedAt: shared ? q.sharedAt ?? new Date() : null },
    include: questionInclude,
  });
  if (shared && !q.isSharedWithClass) await notifyClassOfShare(actor, updated);
  return present(updated, actor);
}

export async function close(actor: Actor, id: string) {
  const q = await load(actor, id);
  if (q.teacherId !== actor.userId && !STAFF.includes(actor.role)) {
    throw ApiError.forbidden("This question was not asked to you", "NOT_YOUR_QUESTION");
  }
  const updated = await prisma.question.update({ where: { id }, data: { status: "CLOSED" }, include: questionInclude });
  return present(updated, actor);
}

export async function remove(actor: Actor, id: string) {
  const q = await load(actor, id);
  if (q.studentId !== actor.userId) throw ApiError.forbidden("You can only delete your own questions", "NOT_QUESTION_OWNER");
  if (q.status !== "OPEN") throw ApiError.badRequest("Answered questions cannot be deleted", "ALREADY_ANSWERED");
  await prisma.question.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date() } });
  return { id, deleted: true };
}

export async function classFeed(
  actor: Actor,
  opts: { classId?: string; sectionId?: string; subjectId?: string; studentId?: string; search?: string },
  page: PageQuery
) {
  let classId = opts.classId;
  let sectionId = opts.sectionId;

  if (actor.role === "STUDENT") {
    const s = await getStudentProfile(actor.userId, actor.tenantId);
    classId = s.classId;
    sectionId = s.sectionId;
  } else if (actor.role === "PARENT") {
    if (!opts.studentId) throw ApiError.badRequest("studentId is required", "STUDENT_REQUIRED");
    await assertParentOwnsChild(actor.userId, opts.studentId, actor.tenantId);
    const s = await getStudentProfile(opts.studentId, actor.tenantId);
    classId = s.classId;
    sectionId = s.sectionId;
  } else {
    if (!classId) throw ApiError.badRequest("classId is required", "CLASS_REQUIRED");
    if (actor.role === "TEACHER") {
      const scopes = await getTeacherScopes(actor.userId, actor.tenantId);
      const ok = sectionId ? scopeCovers(scopes, classId, sectionId) : scopes.some((s) => s.classId === classId);
      if (!ok) throw ApiError.forbidden("You do not teach this class", "NOT_YOUR_CLASS");
    }
  }

  const where: Prisma.QuestionWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    isSharedWithClass: true,
    status: "ANSWERED",
    classId,
    ...(sectionId ? { sectionId } : {}),
    ...(opts.subjectId ? { subjectId: opts.subjectId } : {}),
    ...(opts.search
      ? {
          OR: [
            { title: { contains: opts.search, mode: "insensitive" } },
            { content: { contains: opts.search, mode: "insensitive" } },
            { answer: { contains: opts.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.question.findMany({ where, include: questionInclude, orderBy: { sharedAt: "desc" }, skip: page.skip, take: page.limit }),
    prisma.question.count({ where }),
  ]);
  return { items: rows.map((r) => present(r, actor)), total };
}
