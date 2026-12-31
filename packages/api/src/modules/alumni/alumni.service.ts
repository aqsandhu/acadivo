// ═══════════════════════════════════════════════
// Alumni network (free feature).
//
//  • A student who graduates / leaves is switched to role ALUMNI by the school office. The
//    account keeps its password and number: the login ID STD-LHR001-0123 becomes
//    ALM-LHR001-0123 (the old ID still signs in). All student-only data access ends at once.
//  • Directory per institution with OPT-IN privacy: nothing is listed until the alumnus turns
//    it on, and city / occupation / organisation / university / LinkedIn each have a switch.
//    Phone, e-mail and address are never shown.
//  • Institution posts (events, news) with comments + RSVP; job / internship posts by alumni
//    are moderated by the school before anyone sees them.
//  • Mentorship: alumni opt in; a current student sends a request, the school approves it,
//    then the mentor accepts or declines. Contact details pass only in the mentor's own reply.
// ═══════════════════════════════════════════════

import { AlumniLeaveReason, AlumniPostKind, AlumniPostStatus, AlumniRsvpStatus, AuditAction, AuditSeverity, MentorshipRequestStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { alumniIdFromStudentId, generateUniqueId, parseUniqueId } from "../../utils/idGenerator";
import { audit } from "../auth/auth.audit";
import { sendSms } from "../auth/auth.messaging";
import { revokeAllForUser } from "../auth/token.service";
import { disconnectUser } from "../../realtime";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { getParentUserIds } from "../academic-common/access";
import { schoolDateKey } from "../academic-common/dates";
import { removeStudentFromTransport } from "../transport/transport.service";

export interface AActor {
  userId: string;
  role: string;
  tenantId: string;
}

const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
export const isAlumniStaff = (a: AActor) => STAFF.includes(a.role);
const fullName = (u?: { firstName?: string | null; lastName?: string | null } | null) => (u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "");
const pageOf = (q: { page?: number; limit?: number }) => {
  const page = Math.max(1, Number(q.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(q.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
};

async function staffUserIds(tenantId: string): Promise<string[]> {
  const rows = await prisma.user.findMany({ where: { tenantId, role: { in: ["PRINCIPAL", "ADMIN"] }, isActive: true }, select: { id: true } });
  return rows.map((r) => r.id);
}

async function namesById(tenantId: string, ids: string[]) {
  const list = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, { id: string; name: string; role: string; avatar: string | null; uniqueId: string }>();
  if (list.length === 0) return map;
  const users = await prisma.user.findMany({ where: { tenantId, id: { in: list } }, select: { id: true, firstName: true, lastName: true, role: true, avatar: true, uniqueId: true } });
  for (const u of users) map.set(u.id, { id: u.id, name: fullName(u), role: u.role, avatar: u.avatar, uniqueId: u.uniqueId });
  return map;
}

// ── Student → alumnus ────────────────────────────

export async function graduateStudents(actor: AActor, input: { studentIds: string[]; batchYear: number; reason?: AlumniLeaveReason; sendSms?: boolean }) {
  const reason: AlumniLeaveReason = input.reason ?? "GRADUATED";
  const ids = [...new Set(input.studentIds)];
  const school = await prisma.tenant.findFirst({ where: { id: actor.tenantId }, select: { id: true, code: true, name: true } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, userId: { in: ids }, isDeleted: false },
    select: { userId: true, status: true, class: { select: { name: true } }, user: { select: { id: true, uniqueId: true, role: true, phone: true, firstName: true, isDeleted: true, passwordSetupRequired: true } } },
  });
  const byId = new Map(students.map((s) => [s.userId, s]));
  const converted: Array<{ id: string; uniqueId: string; formerStudentId: string }> = [];
  const skipped: Array<{ studentId: string; reason: string }> = [];

  for (const id of ids) {
    const s = byId.get(id);
    if (!s || s.user.isDeleted) {
      skipped.push({ studentId: id, reason: "NOT_FOUND" });
      continue;
    }
    if (s.user.role !== "STUDENT") {
      skipped.push({ studentId: id, reason: s.user.role === "ALUMNI" ? "ALREADY_ALUMNI" : "NOT_A_STUDENT" });
      continue;
    }
    try {
      const newId = await prisma.$transaction(async (tx) => {
        let uniqueId = parseUniqueId(s.user.uniqueId)?.role === "STUDENT" ? alumniIdFromStudentId(s.user.uniqueId) : null;
        if (uniqueId && (await tx.user.findUnique({ where: { uniqueId }, select: { id: true } }))) uniqueId = null;
        if (!uniqueId) uniqueId = await generateUniqueId(tx, { role: "ALUMNI", tenantId: school.id, schoolCode: school.code });
        await tx.user.update({ where: { id }, data: { role: "ALUMNI", uniqueId, updatedBy: actor.userId } });
        await tx.student.update({ where: { userId: id }, data: { status: reason === "GRADUATED" ? "GRADUATED" : "INACTIVE", updatedBy: actor.userId } });
        await tx.alumniProfile.upsert({
          where: { userId: id },
          update: { batchYear: input.batchYear, reason, formerStudentId: s.user.uniqueId, lastClassName: s.class?.name ?? null, previousStatus: s.status },
          create: { userId: id, tenantId: school.id, batchYear: input.batchYear, reason, formerStudentId: s.user.uniqueId, lastClassName: s.class?.name ?? null, previousStatus: s.status, createdBy: actor.userId },
        });
        return uniqueId;
      });
      converted.push({ id, uniqueId: newId, formerStudentId: s.user.uniqueId });
      // The student session ends now; the next sign-in is an alumni session.
      await revokeAllForUser(id, "role_changed");
      disconnectUser(id, "role_changed");
      await audit({ tenantId: school.id, userId: actor.userId, action: AuditAction.UPDATE, entityType: "User", entityId: id, event: "STUDENT_TO_ALUMNI", severity: AuditSeverity.MEDIUM, meta: { from: s.user.uniqueId, to: newId, batchYear: input.batchYear, reason } });
      if (input.sendSms !== false && s.user.phone) {
        await sendSms(s.user.phone, `Acadivo: ${s.user.firstName}, you are now in the ${school.name} alumni network. Your ID is ${newId} ${s.user.passwordSetupRequired ? "(open Acadivo, choose \"First time here?\" and make your password with the code we text you)" : "(your password is the same)"}.`).catch(() => false);
      }
    } catch (err) {
      skipped.push({ studentId: id, reason: "FAILED" });
    }
  }
  if (converted.length > 0) {
    await removeStudentFromTransport(actor.tenantId, converted.map((c) => c.id));
    await academicNotify({
      tenantId: actor.tenantId,
      userIds: converted.map((c) => c.id),
      template: tpl("alumni.welcome", { school: school.name }),
      type: "ANNOUNCEMENT",
      senderId: actor.userId,
      data: { kind: "alumni", event: "welcome" },
    });
  }
  return { converted, skipped };
}

/** Undo a mistaken switch: the account becomes a student again with its old ID. */
export async function revertAlumnus(actor: AActor, userId: string) {
  const profile = await prisma.alumniProfile.findFirst({ where: { userId, tenantId: actor.tenantId } });
  const user = await prisma.user.findFirst({ where: { id: userId, tenantId: actor.tenantId, role: "ALUMNI" }, select: { id: true, uniqueId: true } });
  if (!profile || !user) throw ApiError.notFound("Alumnus not found in your school", "ALUMNUS_NOT_FOUND");
  const student = await prisma.student.findFirst({ where: { userId, tenantId: actor.tenantId }, select: { userId: true } });
  if (!student) throw ApiError.conflict("This account has no student record to go back to", "NO_STUDENT_RECORD");
  const taken = await prisma.user.findUnique({ where: { uniqueId: profile.formerStudentId }, select: { id: true } });
  if (taken && taken.id !== userId) throw ApiError.conflict("The old student ID is in use by another account", "ID_TAKEN");
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { role: "STUDENT", uniqueId: profile.formerStudentId, updatedBy: actor.userId } }),
    prisma.student.update({ where: { userId }, data: { status: profile.previousStatus ?? "ACTIVE", updatedBy: actor.userId } }),
    prisma.alumniProfile.delete({ where: { userId } }),
    prisma.mentorshipRequest.updateMany({ where: { tenantId: actor.tenantId, mentorId: userId, status: { in: ["PENDING_ADMIN", "PENDING_MENTOR"] } }, data: { status: "CANCELLED" } }),
  ]);
  await revokeAllForUser(userId, "role_changed");
  disconnectUser(userId, "role_changed");
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "ALUMNI_TO_STUDENT", severity: AuditSeverity.MEDIUM, meta: { from: user.uniqueId, to: profile.formerStudentId } });
  return { id: userId, uniqueId: profile.formerStudentId, role: "STUDENT" };
}

// ── Profiles + directory ─────────────────────────

type ProfileRow = Prisma.AlumniProfileGetPayload<Record<string, never>>;
type UserLite = { id: string; firstName: string; lastName: string; avatar: string | null; uniqueId: string; isActive: boolean; phone?: string | null; email?: string | null };

/** What other alumni / students see: only what the alumnus switched on. */
function publicCard(p: ProfileRow, u: UserLite) {
  return {
    id: p.userId,
    name: fullName(u),
    avatar: u.avatar,
    batchYear: p.batchYear,
    currentCity: p.showCity ? p.currentCity : null,
    occupation: p.showOccupation ? p.occupation : null,
    organization: p.showOrganization ? p.organization : null,
    university: p.showUniversity ? p.university : null,
    linkedinUrl: p.showLinkedin ? p.linkedinUrl : null,
    mentorshipOptIn: p.mentorshipOptIn,
    mentorshipTopics: p.mentorshipOptIn ? p.mentorshipTopics : null,
  };
}

/** The alumnus' own view / the school office's view. */
function fullCard(p: ProfileRow, u: UserLite, forStaff: boolean) {
  return {
    id: p.userId,
    uniqueId: u.uniqueId,
    formerStudentId: p.formerStudentId,
    name: fullName(u),
    firstName: u.firstName,
    lastName: u.lastName,
    avatar: u.avatar,
    isActive: u.isActive,
    ...(forStaff ? { phone: u.phone ?? null, email: u.email ?? null } : {}),
    batchYear: p.batchYear,
    reason: p.reason,
    lastClassName: p.lastClassName,
    currentCity: p.currentCity,
    occupation: p.occupation,
    organization: p.organization,
    university: p.university,
    linkedinUrl: p.linkedinUrl,
    bio: p.bio,
    privacy: { showInDirectory: p.showInDirectory, showCity: p.showCity, showOccupation: p.showOccupation, showOrganization: p.showOrganization, showUniversity: p.showUniversity, showLinkedin: p.showLinkedin },
    mentorshipOptIn: p.mentorshipOptIn,
    mentorshipTopics: p.mentorshipTopics,
    joinedAt: p.createdAt,
  };
}

const userLite = { id: true, firstName: true, lastName: true, avatar: true, uniqueId: true, isActive: true, phone: true, email: true } as const;

async function loadOwnProfile(actor: AActor) {
  const [p, u] = await Promise.all([
    prisma.alumniProfile.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId } }),
    prisma.user.findFirst({ where: { id: actor.userId, tenantId: actor.tenantId }, select: userLite }),
  ]);
  if (!p || !u) throw ApiError.notFound("Alumni profile not found", "ALUMNI_PROFILE_NOT_FOUND");
  return { p, u };
}

export async function getMyProfile(actor: AActor) {
  const { p, u } = await loadOwnProfile(actor);
  return { ...fullCard(p, u, false), preview: publicCard(p, u) };
}

export async function updateMyProfile(actor: AActor, input: Prisma.AlumniProfileUncheckedUpdateInput) {
  await loadOwnProfile(actor);
  const allowed = ["currentCity", "occupation", "organization", "university", "linkedinUrl", "bio", "showInDirectory", "showCity", "showOccupation", "showOrganization", "showUniversity", "showLinkedin", "mentorshipOptIn", "mentorshipTopics"] as const;
  const data: Record<string, unknown> = {};
  for (const k of allowed) if ((input as Record<string, unknown>)[k] !== undefined) data[k] = (input as Record<string, unknown>)[k];
  await prisma.alumniProfile.update({ where: { userId: actor.userId }, data });
  return getMyProfile(actor);
}

async function nameMatchIds(tenantId: string, q: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { tenantId, role: "ALUMNI", OR: [{ firstName: { contains: q, mode: "insensitive" } }, { lastName: { contains: q, mode: "insensitive" } }, { uniqueId: { contains: q.toUpperCase() } }] },
    select: { id: true },
    take: 1000,
  });
  return users.map((u) => u.id);
}

async function activeAlumniIds(tenantId: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, UserLite>();
  const users = await prisma.user.findMany({ where: { tenantId, id: { in: ids }, role: "ALUMNI", isActive: true, isDeleted: false }, select: userLite });
  return new Map(users.map((u) => [u.id, u as UserLite]));
}

/** Directory for alumni + staff. Filters only match fields the alumnus made visible. */
export async function directory(actor: AActor, q: { page?: number; limit?: number; batch?: number; city?: string; profession?: string; q?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.AlumniProfileWhereInput = {
    tenantId: actor.tenantId,
    showInDirectory: true,
    ...(q.batch ? { batchYear: q.batch } : {}),
    ...(q.city ? { showCity: true, currentCity: { contains: q.city, mode: "insensitive" } } : {}),
    ...(q.profession ? { showOccupation: true, occupation: { contains: q.profession, mode: "insensitive" } } : {}),
    ...(q.q ? { userId: { in: await nameMatchIds(actor.tenantId, q.q) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.alumniProfile.findMany({ where, orderBy: [{ batchYear: "desc" }, { createdAt: "asc" }], skip, take: limit }),
    prisma.alumniProfile.count({ where }),
  ]);
  const users = await activeAlumniIds(actor.tenantId, rows.map((r) => r.userId));
  return { items: rows.filter((r) => users.has(r.userId)).map((r) => publicCard(r, users.get(r.userId)!)), total, page, limit };
}

/** Everyone the school switched to alumni (office view, includes people who did not opt in). */
export async function members(actor: AActor, q: { page?: number; limit?: number; batch?: number; q?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.AlumniProfileWhereInput = { tenantId: actor.tenantId, ...(q.batch ? { batchYear: q.batch } : {}), ...(q.q ? { userId: { in: await nameMatchIds(actor.tenantId, q.q) } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.alumniProfile.findMany({ where, orderBy: [{ batchYear: "desc" }, { createdAt: "desc" }], skip, take: limit }),
    prisma.alumniProfile.count({ where }),
  ]);
  const users = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: rows.map((r) => r.userId) } }, select: userLite });
  const by = new Map(users.map((u) => [u.id, u]));
  return { items: rows.filter((r) => by.has(r.userId)).map((r) => fullCard(r, by.get(r.userId)!, true)), total, page, limit };
}

export async function batches(actor: AActor) {
  const rows = await prisma.alumniProfile.groupBy({ by: ["batchYear"], where: { tenantId: actor.tenantId, ...(isAlumniStaff(actor) ? {} : { showInDirectory: true }) }, _count: { _all: true }, orderBy: { batchYear: "desc" } });
  return rows.map((r) => ({ batchYear: r.batchYear, count: r._count._all }));
}

/** Alumni who offered guidance. Students see this list to pick a mentor. */
export async function mentors(actor: AActor, q: { page?: number; limit?: number; q?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.AlumniProfileWhereInput = {
    tenantId: actor.tenantId,
    mentorshipOptIn: true,
    ...(q.q ? { OR: [{ mentorshipTopics: { contains: q.q, mode: "insensitive" } }, { showOccupation: true, occupation: { contains: q.q, mode: "insensitive" } }, { userId: { in: await nameMatchIds(actor.tenantId, q.q) } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.alumniProfile.findMany({ where, orderBy: [{ batchYear: "desc" }, { createdAt: "asc" }], skip, take: limit }),
    prisma.alumniProfile.count({ where }),
  ]);
  const users = await activeAlumniIds(actor.tenantId, rows.map((r) => r.userId));
  return { items: rows.filter((r) => users.has(r.userId)).map((r) => publicCard(r, users.get(r.userId)!)), total, page, limit };
}

// ── Posts (events, news, jobs, internships) ──────

export interface PostInput {
  kind: AlumniPostKind;
  title: string;
  content: string;
  eventAt?: string | null;
  location?: string | null;
  company?: string | null;
  applyUrl?: string | null;
}

const JOB_KINDS: AlumniPostKind[] = ["JOB", "INTERNSHIP"];

/** Which posts the actor may see at all. */
function visibilityWhere(actor: AActor): Prisma.AlumniPostWhereInput {
  const base = { tenantId: actor.tenantId, isDeleted: false };
  if (isAlumniStaff(actor)) return base;
  if (actor.role === "ALUMNI") return { ...base, OR: [{ status: "APPROVED" }, { authorId: actor.userId }] };
  // Current students: the approved job / internship board only.
  return { ...base, status: "APPROVED", kind: { in: JOB_KINDS } };
}

/** An event is over once its day (in Pakistan) has passed: nobody is asked "will you come?" any more. */
const eventOver = (p: { kind: string; eventAt: Date | null }) => p.kind === "EVENT" && !!p.eventAt && schoolDateKey(p.eventAt) < schoolDateKey();

type PostRow = Prisma.AlumniPostGetPayload<{ include: { _count: { select: { comments: true; rsvps: true } } } }>;

async function presentPosts(actor: AActor, rows: PostRow[]) {
  const people = await namesById(actor.tenantId, rows.map((r) => r.authorId));
  const ids = rows.map((r) => r.id);
  const [myRsvps, going, comments] = await Promise.all([
    ids.length ? prisma.alumniRsvp.findMany({ where: { tenantId: actor.tenantId, postId: { in: ids }, userId: actor.userId }, select: { postId: true, status: true } }) : Promise.resolve([]),
    ids.length ? prisma.alumniRsvp.groupBy({ by: ["postId"], where: { tenantId: actor.tenantId, postId: { in: ids }, status: "GOING" }, _count: { _all: true } }) : Promise.resolve([]),
    ids.length ? prisma.alumniComment.groupBy({ by: ["postId"], where: { tenantId: actor.tenantId, postId: { in: ids }, isDeleted: false }, _count: { _all: true } }) : Promise.resolve([]),
  ]);
  const mine = new Map(myRsvps.map((r) => [r.postId, r.status]));
  const goingBy = new Map(going.map((g) => [g.postId, g._count._all]));
  const commentsBy = new Map(comments.map((c) => [c.postId, c._count._all]));
  return rows.map((r) => {
    const a = people.get(r.authorId);
    const own = r.authorId === actor.userId;
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      content: r.body,
      eventAt: r.eventAt,
      eventOver: eventOver(r),
      location: r.location,
      company: r.company,
      applyUrl: r.applyUrl,
      status: r.status,
      moderationNote: own || isAlumniStaff(actor) ? r.moderationNote : null,
      author: a ? { id: a.id, name: a.name, role: a.role, avatar: a.avatar } : null,
      isMine: own,
      commentCount: commentsBy.get(r.id) ?? 0,
      goingCount: goingBy.get(r.id) ?? 0,
      myRsvp: mine.get(r.id) ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  });
}

const postInclude = { _count: { select: { comments: true, rsvps: true } } } as const;

export async function listPosts(actor: AActor, q: { page?: number; limit?: number; kind?: AlumniPostKind; status?: AlumniPostStatus; mine?: string }) {
  const { page, limit, skip } = pageOf(q);
  const where: Prisma.AlumniPostWhereInput = {
    AND: [
      visibilityWhere(actor),
      {
        tenantId: actor.tenantId,
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.status && (isAlumniStaff(actor) || q.mine === "true") ? { status: q.status } : {}),
        ...(q.mine === "true" ? { authorId: actor.userId } : {}),
      },
    ],
  };
  const [rows, total] = await Promise.all([
    prisma.alumniPost.findMany({ where: { tenantId: actor.tenantId, ...where }, include: postInclude, orderBy: [{ createdAt: "desc" }], skip, take: limit }),
    prisma.alumniPost.count({ where: { tenantId: actor.tenantId, ...where } }),
  ]);
  return { items: await presentPosts(actor, rows), total, page, limit };
}

async function loadVisiblePost(actor: AActor, id: string) {
  const post = await prisma.alumniPost.findFirst({ where: { AND: [{ id, tenantId: actor.tenantId }, visibilityWhere(actor)] }, include: postInclude });
  if (!post) throw ApiError.notFound("Post not found", "POST_NOT_FOUND");
  return post;
}

export async function getPost(actor: AActor, id: string) {
  const post = await loadVisiblePost(actor, id);
  const [card] = await presentPosts(actor, [post]);
  // Students read the job board; the discussion is for alumni and the school.
  const rows = actor.role === "STUDENT" ? [] : await prisma.alumniComment.findMany({ where: { tenantId: actor.tenantId, postId: id, isDeleted: false }, orderBy: { createdAt: "asc" }, take: 300 });
  const people = await namesById(actor.tenantId, rows.map((c) => c.authorId));
  return {
    ...card,
    comments: rows.map((c) => ({ id: c.id, content: c.body, createdAt: c.createdAt, isMine: c.authorId === actor.userId, author: people.get(c.authorId) ? { id: c.authorId, name: people.get(c.authorId)!.name, role: people.get(c.authorId)!.role, avatar: people.get(c.authorId)!.avatar } : null })),
  };
}

export async function createPost(actor: AActor, input: PostInput) {
  const staff = isAlumniStaff(actor);
  if (!staff && !JOB_KINDS.includes(input.kind)) throw ApiError.forbidden("Only the institution can post events and news. You can share a job or an internship.", "KIND_NOT_ALLOWED");
  const post = await prisma.alumniPost.create({
    data: {
      tenantId: actor.tenantId,
      authorId: actor.userId,
      kind: input.kind,
      title: input.title,
      body: input.content,
      eventAt: input.eventAt ? new Date(input.eventAt) : null,
      location: input.location ?? null,
      company: input.company ?? null,
      applyUrl: input.applyUrl ?? null,
      status: staff ? "APPROVED" : "PENDING",
      ...(staff ? { moderatedBy: actor.userId, moderatedAt: new Date() } : {}),
    },
    include: postInclude,
  });
  if (staff) {
    if (input.kind === "EVENT" || input.kind === "NEWS") await notifyAllAlumni(actor, tpl("alumni.newPost", { kind: input.kind, title: input.title }), post.id);
  } else {
    await academicNotify({ tenantId: actor.tenantId, userIds: await staffUserIds(actor.tenantId), template: tpl("alumni.postPending", { title: input.title }), type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "alumni", event: "post_pending", postId: post.id } });
  }
  return (await presentPosts(actor, [post]))[0];
}

async function notifyAllAlumni(actor: AActor, template: TemplateRef, postId: string) {
  const users = await prisma.user.findMany({ where: { tenantId: actor.tenantId, role: "ALUMNI", isActive: true }, select: { id: true }, take: 5000 });
  await academicNotify({ tenantId: actor.tenantId, userIds: users.map((u) => u.id), template, type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "alumni", event: "post", postId } });
}

async function loadManagedPost(actor: AActor, id: string) {
  const post = await prisma.alumniPost.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: postInclude });
  if (!post) throw ApiError.notFound("Post not found", "POST_NOT_FOUND");
  if (!isAlumniStaff(actor) && post.authorId !== actor.userId) throw ApiError.forbidden("You can only change your own posts", "NOT_OWNER");
  return post;
}

export async function updatePost(actor: AActor, id: string, input: Partial<Omit<PostInput, "kind">>) {
  const post = await loadManagedPost(actor, id);
  const staff = isAlumniStaff(actor);
  const updated = await prisma.alumniPost.update({
    where: { id: post.id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { body: input.content } : {}),
      ...(input.eventAt !== undefined ? { eventAt: input.eventAt ? new Date(input.eventAt) : null } : {}),
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.company !== undefined ? { company: input.company } : {}),
      ...(input.applyUrl !== undefined ? { applyUrl: input.applyUrl } : {}),
      // An edited alumni post is reviewed again before it is shown.
      ...(staff ? {} : { status: "PENDING" as const, moderatedBy: null, moderatedAt: null, moderationNote: null }),
    },
    include: postInclude,
  });
  return (await presentPosts(actor, [updated]))[0];
}

export async function deletePost(actor: AActor, id: string) {
  const post = await loadManagedPost(actor, id);
  await prisma.alumniPost.update({ where: { id: post.id }, data: { isDeleted: true } });
  return { id, removed: true };
}

export async function moderatePost(actor: AActor, id: string, input: { decision: "APPROVED" | "REJECTED"; note?: string | null }) {
  const post = await loadManagedPost(actor, id);
  const updated = await prisma.alumniPost.update({ where: { id: post.id }, data: { status: input.decision, moderatedBy: actor.userId, moderatedAt: new Date(), moderationNote: input.note ?? null }, include: postInclude });
  if (post.authorId !== actor.userId) {
    await academicNotify({
      tenantId: actor.tenantId,
      userIds: [post.authorId],
      template: input.decision === "APPROVED" ? tpl("alumni.postApproved", { title: post.title }) : tpl("alumni.postRejected", { title: post.title, note: input.note ?? null }),
      type: "ANNOUNCEMENT",
      senderId: actor.userId,
      data: { kind: "alumni", event: "post_moderated", postId: post.id, decision: input.decision },
    });
  }
  return (await presentPosts(actor, [updated]))[0];
}

export async function addComment(actor: AActor, postId: string, content: string) {
  const post = await loadVisiblePost(actor, postId);
  if (post.status !== "APPROVED") throw ApiError.conflict("Comments open once the post is approved", "POST_NOT_APPROVED");
  const c = await prisma.alumniComment.create({ data: { tenantId: actor.tenantId, postId, authorId: actor.userId, body: content } });
  const me = (await namesById(actor.tenantId, [actor.userId])).get(actor.userId);
  return { id: c.id, content: c.body, createdAt: c.createdAt, isMine: true, author: me ? { id: me.id, name: me.name, role: me.role, avatar: me.avatar } : null };
}

export async function deleteComment(actor: AActor, id: string) {
  const c = await prisma.alumniComment.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!c) throw ApiError.notFound("Comment not found", "COMMENT_NOT_FOUND");
  if (!isAlumniStaff(actor) && c.authorId !== actor.userId) throw ApiError.forbidden("You can only delete your own comments", "NOT_OWNER");
  await prisma.alumniComment.update({ where: { id }, data: { isDeleted: true } });
  return { id, removed: true };
}

export async function rsvp(actor: AActor, postId: string, status: AlumniRsvpStatus) {
  const post = await loadVisiblePost(actor, postId);
  if (post.kind !== "EVENT" || post.status !== "APPROVED") throw ApiError.badRequest("You can only RSVP to an event", "NOT_AN_EVENT");
  if (eventOver(post)) throw ApiError.badRequest("This event is over", "EVENT_OVER");
  await prisma.alumniRsvp.upsert({ where: { postId_userId: { postId, userId: actor.userId } }, update: { status }, create: { tenantId: actor.tenantId, postId, userId: actor.userId, status } });
  const goingCount = await prisma.alumniRsvp.count({ where: { tenantId: actor.tenantId, postId, status: "GOING" } });
  return { postId, myRsvp: status, goingCount };
}

export async function listRsvps(actor: AActor, postId: string) {
  await loadVisiblePost(actor, postId);
  const rows = await prisma.alumniRsvp.findMany({ where: { tenantId: actor.tenantId, postId }, orderBy: { updatedAt: "desc" }, take: 2000 });
  const people = await namesById(actor.tenantId, rows.map((r) => r.userId));
  const profiles = await prisma.alumniProfile.findMany({ where: { tenantId: actor.tenantId, userId: { in: rows.map((r) => r.userId) } }, select: { userId: true, batchYear: true } });
  const batchBy = new Map(profiles.map((p) => [p.userId, p.batchYear]));
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return {
    counts: { going: count("GOING"), maybe: count("MAYBE"), notGoing: count("NOT_GOING") },
    items: rows.map((r) => ({ userId: r.userId, name: people.get(r.userId)?.name ?? "", uniqueId: people.get(r.userId)?.uniqueId ?? null, batchYear: batchBy.get(r.userId) ?? null, status: r.status, at: r.updatedAt })),
  };
}

// ── Mentorship ───────────────────────────────────

const OPEN: MentorshipRequestStatus[] = ["PENDING_ADMIN", "PENDING_MENTOR"];
const MAX_OPEN_REQUESTS = 5;

async function presentRequests(actor: AActor, rows: Prisma.MentorshipRequestGetPayload<Record<string, never>>[]) {
  const people = await namesById(actor.tenantId, rows.flatMap((r) => [r.studentId, r.mentorId]));
  const students = rows.length
    ? await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: rows.map((r) => r.studentId) } }, select: { userId: true, class: { select: { name: true } } } })
    : [];
  const classBy = new Map(students.map((s) => [s.userId, s.class?.name ?? null]));
  const profiles = rows.length ? await prisma.alumniProfile.findMany({ where: { tenantId: actor.tenantId, userId: { in: rows.map((r) => r.mentorId) } }, select: { userId: true, batchYear: true } }) : [];
  const batchBy = new Map(profiles.map((p) => [p.userId, p.batchYear]));
  const staff = isAlumniStaff(actor);
  return rows.map((r) => ({
    id: r.id,
    topic: r.topic,
    message: r.message,
    status: r.status,
    student: { id: r.studentId, name: people.get(r.studentId)?.name ?? "", className: classBy.get(r.studentId) ?? null, ...(staff ? { uniqueId: people.get(r.studentId)?.uniqueId ?? null } : {}) },
    mentor: { id: r.mentorId, name: people.get(r.mentorId)?.name ?? "", batchYear: batchBy.get(r.mentorId) ?? null },
    adminNote: staff || actor.userId === r.studentId ? r.adminNote : null,
    // The mentor's reply (how to get in touch) reaches the student only after the mentor accepted.
    mentorReply: staff || actor.userId === r.mentorId || r.status === "ACCEPTED" || r.status === "DECLINED" ? r.mentorReply : null,
    decidedAt: r.decidedAt,
    respondedAt: r.respondedAt,
    createdAt: r.createdAt,
  }));
}

export async function createMentorshipRequest(actor: AActor, input: { mentorId: string; topic: string; message: string }) {
  const mentor = await prisma.alumniProfile.findFirst({ where: { userId: input.mentorId, tenantId: actor.tenantId, mentorshipOptIn: true }, select: { userId: true } });
  const mentorUser = mentor ? await prisma.user.findFirst({ where: { id: input.mentorId, tenantId: actor.tenantId, role: "ALUMNI", isActive: true }, select: { id: true } }) : null;
  if (!mentor || !mentorUser) throw ApiError.notFound("This alumnus is not offering mentorship", "MENTOR_NOT_FOUND");
  const open = await prisma.mentorshipRequest.findMany({ where: { tenantId: actor.tenantId, studentId: actor.userId, status: { in: OPEN } }, select: { mentorId: true } });
  if (open.some((o) => o.mentorId === input.mentorId)) throw ApiError.conflict("You already have an open request with this mentor", "REQUEST_EXISTS");
  if (open.length >= MAX_OPEN_REQUESTS) throw ApiError.conflict(`You can have at most ${MAX_OPEN_REQUESTS} open requests`, "TOO_MANY_REQUESTS");
  const row = await prisma.mentorshipRequest.create({ data: { tenantId: actor.tenantId, studentId: actor.userId, mentorId: input.mentorId, topic: input.topic, message: input.message } });
  await academicNotify({ tenantId: actor.tenantId, userIds: await staffUserIds(actor.tenantId), template: tpl("mentorship.pendingReview", { topic: input.topic }), type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "alumni", event: "mentorship_pending", requestId: row.id } });
  return (await presentRequests(actor, [row]))[0];
}

export async function listMentorshipRequests(actor: AActor, q: { page?: number; limit?: number; status?: MentorshipRequestStatus }) {
  const { page, limit, skip } = pageOf(q);
  const scope: Prisma.MentorshipRequestWhereInput = isAlumniStaff(actor)
    ? {}
    : actor.role === "ALUMNI"
      ? // A mentor only ever sees requests the school approved.
        { mentorId: actor.userId, status: { in: ["PENDING_MENTOR", "ACCEPTED", "DECLINED"] } }
      : { studentId: actor.userId };
  const where: Prisma.MentorshipRequestWhereInput = { AND: [{ tenantId: actor.tenantId }, scope, q.status ? { status: q.status } : {}] };
  const [rows, total] = await Promise.all([
    prisma.mentorshipRequest.findMany({ where: { tenantId: actor.tenantId, ...where }, orderBy: { createdAt: "desc" }, skip, take: limit }),
    prisma.mentorshipRequest.count({ where: { tenantId: actor.tenantId, ...where } }),
  ]);
  return { items: await presentRequests(actor, rows), total, page, limit };
}

async function loadRequest(actor: AActor, id: string) {
  const r = await prisma.mentorshipRequest.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!r) throw ApiError.notFound("Request not found", "REQUEST_NOT_FOUND");
  return r;
}

export async function decideMentorshipRequest(actor: AActor, id: string, input: { decision: "APPROVE" | "REJECT"; note?: string | null }) {
  const r = await loadRequest(actor, id);
  if (r.status !== "PENDING_ADMIN") throw ApiError.conflict("This request was already reviewed", "ALREADY_DECIDED");
  const status: MentorshipRequestStatus = input.decision === "APPROVE" ? "PENDING_MENTOR" : "REJECTED";
  const changed = await prisma.mentorshipRequest.updateMany({ where: { id, tenantId: actor.tenantId, status: "PENDING_ADMIN" }, data: { status, decidedBy: actor.userId, decidedAt: new Date(), adminNote: input.note ?? null } });
  if (changed.count === 0) throw ApiError.conflict("This request was already reviewed", "ALREADY_DECIDED");
  if (status === "PENDING_MENTOR") {
    await academicNotify({ tenantId: actor.tenantId, userIds: [r.mentorId], template: tpl("mentorship.request", { topic: r.topic }), type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "alumni", event: "mentorship_request", requestId: r.id } });
  } else {
    await academicNotify({ tenantId: actor.tenantId, userIds: [r.studentId], template: tpl("mentorship.rejected", { topic: r.topic, note: input.note ?? null }), type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "alumni", event: "mentorship_rejected", requestId: r.id } });
  }
  return (await presentRequests(actor, [await loadRequest(actor, id)]))[0];
}

export async function respondMentorshipRequest(actor: AActor, id: string, input: { accept: boolean; reply?: string | null }) {
  const r = await loadRequest(actor, id);
  if (r.mentorId !== actor.userId) throw ApiError.forbidden("This request was not sent to you", "NOT_OWNER");
  if (r.status !== "PENDING_MENTOR") throw ApiError.conflict(r.status === "PENDING_ADMIN" ? "Request not found" : "You already answered this request", "NOT_PENDING");
  // Accepting with no reply left the student with "Accepted" and no way to reach the mentor: nothing can be written later.
  if (input.accept && !(input.reply ?? "").trim()) throw ApiError.badRequest("Write a short reply so the student knows how to reach you", "REPLY_REQUIRED");
  const status: MentorshipRequestStatus = input.accept ? "ACCEPTED" : "DECLINED";
  const changed = await prisma.mentorshipRequest.updateMany({ where: { id, tenantId: actor.tenantId, status: "PENDING_MENTOR" }, data: { status, mentorReply: input.reply ?? null, respondedAt: new Date() } });
  if (changed.count === 0) throw ApiError.conflict("You already answered this request", "NOT_PENDING");
  // The student hears the answer; parents are told when a mentor is now in touch with their child.
  const parents = input.accept ? await getParentUserIds(actor.tenantId, [r.studentId]) : [];
  await academicNotify({
    tenantId: actor.tenantId,
    userIds: [r.studentId],
    template: tpl(input.accept ? "mentorship.accepted" : "mentorship.declined", { topic: r.topic }),
    type: "ANNOUNCEMENT",
    senderId: actor.userId,
    data: { kind: "alumni", event: input.accept ? "mentorship_accepted" : "mentorship_declined", requestId: r.id },
  });
  if (parents.length > 0) {
    await academicNotify({ tenantId: actor.tenantId, userIds: parents, template: tpl("mentorship.startedParent", { topic: r.topic }), type: "ANNOUNCEMENT", data: { kind: "alumni", event: "mentorship_accepted_parent", requestId: r.id, studentId: r.studentId } });
  }
  return (await presentRequests(actor, [await loadRequest(actor, id)]))[0];
}

export async function cancelMentorshipRequest(actor: AActor, id: string) {
  const r = await loadRequest(actor, id);
  if (r.studentId !== actor.userId) throw ApiError.forbidden("This is not your request", "NOT_OWNER");
  if (!OPEN.includes(r.status)) throw ApiError.conflict("This request can no longer be cancelled", "NOT_PENDING");
  await prisma.mentorshipRequest.update({ where: { id }, data: { status: "CANCELLED" } });
  return { id, status: "CANCELLED" };
}
