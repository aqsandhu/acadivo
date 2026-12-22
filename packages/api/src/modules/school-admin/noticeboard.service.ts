/**
 * @file src/modules/school-admin/noticeboard.service.ts
 * @description School noticeboard: post, categories (exam / holiday / event / general),
 * pin / unpin, archive (automatic on expiry + manual), audiences (roles and optionally one
 * class / section), notification on publish.
 *
 * THE noticeboard service. All three entry points use it, so a notice posted by any role has the
 * same fields (category, pin, archive, audience) and shows the same way to every viewer:
 *  - /school-admin/announcements  (administration, principal)
 *  - /principal/notices           (principal)
 *  - /communication/announcements (every role's feed; teachers post class notices)
 * Exported: createAnnouncement / updateAnnouncement / setPinned / setArchived / deleteAnnouncement,
 * listAnnouncements (management list), listVisibleAnnouncements / getVisibleAnnouncement (feeds),
 * visibilityWhere(user) and audienceFromLegacy(targetAudience).
 */

import { AnnouncementCategory, AnnouncementPriority, AnnouncementTargetAudience, AuditAction, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { sendNotification } from "./notify.adapter";
import { emitToUsers, SOCKET_EVENTS } from "../communication/realtime.adapter";
import { pageMeta, type Actor } from "./people.service";

/** Who acts on the noticeboard (id = user id). */
export type BoardActor = Actor;

export type AudienceRole = Extract<UserRole, "TEACHER" | "STUDENT" | "PARENT" | "ADMIN" | "PRINCIPAL">;
const ALL_AUDIENCE: AudienceRole[] = ["TEACHER", "STUDENT", "PARENT", "ADMIN", "PRINCIPAL"];

export interface AnnouncementInput {
  title: string;
  content: string;
  category?: AnnouncementCategory;
  priority?: AnnouncementPriority;
  audience?: "ALL" | AudienceRole[];
  classId?: string;
  sectionId?: string;
  isPinned?: boolean;
  expiresAt?: Date | null;
  attachments?: Array<{ url: string; name?: string; type?: string }>;
  notify?: boolean;
}

const include = {
  postedByUser: { select: { id: true, uniqueId: true, firstName: true, lastName: true, avatar: true, role: true } },
  targetClass: { select: { id: true, name: true } },
  targetSection: { select: { id: true, name: true } },
} satisfies Prisma.AnnouncementInclude;

type Row = Prisma.AnnouncementGetPayload<{ include: typeof include }>;

/**
 * One response shape for every entry point: the raw columns (postedBy = author id), plus
 * `postedByUser` / `author` (the author with fullName), `audience` (roles or "ALL") and `status`.
 */
function present(a: Row) {
  const { postedByUser, targetClass, targetSection, ...rest } = a;
  const isExpired = !!a.expiresAt && a.expiresAt < new Date();
  const author = postedByUser ? { ...postedByUser, fullName: `${postedByUser.firstName} ${postedByUser.lastName}`.trim() } : null;
  return {
    ...rest,
    audience: a.targetRoles.length ? a.targetRoles : "ALL",
    postedByUser: author,
    author,
    targetClass,
    targetSection,
    status: a.isArchived || isExpired ? "archived" : "active",
  };
}

export type PresentedAnnouncement = ReturnType<typeof present>;

/**
 * Older clients send a single `targetAudience` (ALL / TEACHERS / STUDENTS / PARENTS / ADMIN / CLASS).
 * A CLASS notice goes to the class's students, their parents and its teachers.
 */
export function audienceFromLegacy(targetAudience?: string | null): "ALL" | AudienceRole[] {
  switch (targetAudience) {
    case "TEACHERS":
      return ["TEACHER"];
    case "STUDENTS":
      return ["STUDENT"];
    case "PARENTS":
      return ["PARENT"];
    case "ADMIN":
      return ["ADMIN", "PRINCIPAL"];
    case "CLASS":
      return ["STUDENT", "PARENT", "TEACHER"];
    default:
      return "ALL";
  }
}

function legacyAudience(roles: AudienceRole[], classId?: string | null): AnnouncementTargetAudience {
  if (classId) return "CLASS";
  if (roles.length === 1) {
    return ({ TEACHER: "TEACHERS", STUDENT: "STUDENTS", PARENT: "PARENTS", ADMIN: "ADMIN", PRINCIPAL: "ADMIN" } as const)[roles[0]];
  }
  return "ALL";
}

async function assertTarget(tenantId: string, classId?: string | null, sectionId?: string | null) {
  if (sectionId) {
    const s = await prisma.section.findFirst({ where: { id: sectionId, tenantId, ...(classId ? { classId } : {}) }, select: { classId: true } });
    if (!s) throw ApiError.badRequest("Class / section not found in your school", "INVALID_CLASS_SECTION");
    return { classId: s.classId, sectionId };
  }
  if (classId) {
    const c = await prisma.class.findFirst({ where: { id: classId, tenantId }, select: { id: true } });
    if (!c) throw ApiError.badRequest("Class not found in your school", "INVALID_CLASS_SECTION");
  }
  return { classId: classId ?? null, sectionId: null };
}

/** Auto-archive everything past its expiry (optionally for one school). Safe to run from cron. */
export async function archiveExpiredAnnouncements(tenantId?: string): Promise<number> {
  const res = await prisma.announcement.updateMany({
    where: { ...(tenantId ? { tenantId } : {}), isArchived: false, expiresAt: { lt: new Date() } },
    data: { isArchived: true, archivedAt: new Date() },
  });
  return res.count;
}

/** Recipients of an announcement (active users, excluding the author). */
export async function resolveAnnouncementRecipients(
  tenantId: string,
  roles: AudienceRole[],
  target: { classId: string | null; sectionId: string | null },
  excludeUserId?: string
): Promise<string[]> {
  const ids = new Set<string>();
  const scoped = !!(target.classId || target.sectionId);
  const studentScope: Prisma.StudentWhereInput = {
    tenantId,
    ...(target.sectionId ? { sectionId: target.sectionId } : target.classId ? { classId: target.classId } : {}),
    user: { isActive: true },
  };
  if (roles.includes("STUDENT")) {
    (await prisma.student.findMany({ where: studentScope, select: { userId: true } })).forEach((s) => ids.add(s.userId));
  }
  if (roles.includes("PARENT")) {
    (await prisma.studentParent.findMany({
      where: { tenantId, isDeleted: false, student: studentScope, parent: { user: { isActive: true } } },
      select: { parentId: true },
    })).forEach((p) => ids.add(p.parentId));
  }
  if (roles.includes("TEACHER")) {
    const where: Prisma.TeacherWhereInput = scoped
      ? {
          tenantId,
          user: { isActive: true },
          OR: [
            { subjects: { some: { isActive: true, ...(target.sectionId ? { sectionId: target.sectionId } : { classId: target.classId as string }) } } },
            target.sectionId ? { assignedSectionId: target.sectionId } : { assignedClassId: target.classId },
          ],
        }
      : { tenantId, user: { isActive: true } };
    (await prisma.teacher.findMany({ where, select: { userId: true } })).forEach((t) => ids.add(t.userId));
  }
  const staffRoles = roles.filter((r) => r === "ADMIN" || r === "PRINCIPAL");
  if (staffRoles.length) {
    (await prisma.user.findMany({ where: { tenantId, role: { in: staffRoles }, isActive: true }, select: { id: true } })).forEach((u) => ids.add(u.id));
  }
  if (excludeUserId) ids.delete(excludeUserId);
  return Array.from(ids);
}

export async function createAnnouncement(actor: Actor, input: AnnouncementInput) {
  const roles: AudienceRole[] = !input.audience || input.audience === "ALL" ? [] : Array.from(new Set(input.audience));
  const target = await assertTarget(actor.tenantId, input.classId, input.sectionId);
  const created = await prisma.announcement.create({
    data: {
      tenantId: actor.tenantId,
      postedBy: actor.id,
      title: input.title,
      content: input.content,
      category: input.category ?? "GENERAL",
      priority: input.priority ?? "NORMAL",
      targetRoles: roles,
      targetAudience: legacyAudience(roles, target.classId),
      targetClassId: target.classId,
      targetSectionId: target.sectionId,
      isPinned: !!input.isPinned,
      pinnedAt: input.isPinned ? new Date() : null,
      expiresAt: input.expiresAt ?? null,
      attachments: input.attachments ? (input.attachments as Prisma.InputJsonValue) : undefined,
      createdBy: actor.id,
    },
    include,
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.CREATE, entityType: "Announcement", entityId: created.id, event: "ANNOUNCEMENT_POSTED" });

  let notified = 0;
  if (input.notify !== false) {
    const recipients = await resolveAnnouncementRecipients(actor.tenantId, roles.length ? roles : ALL_AUDIENCE, target, actor.id);
    const res = await sendNotification({
      tenantId: actor.tenantId,
      userIds: recipients,
      title: created.title,
      body: created.content.length > 200 ? `${created.content.slice(0, 197)}...` : created.content,
      type: "ANNOUNCEMENT",
      priority: created.priority,
      senderId: actor.id,
      data: { kind: "ANNOUNCEMENT", announcementId: created.id, category: created.category, categoryLabel: categoryLabel(created.category) },
    });
    notified = res.delivered;
    emitToUsers(recipients, SOCKET_EVENTS.ANNOUNCEMENT_NEW, {
      id: created.id,
      title: created.title,
      category: created.category,
      priority: created.priority,
      isPinned: created.isPinned,
    });
  }
  return { ...present(created), notifiedCount: notified };
}

function categoryLabel(c: AnnouncementCategory) {
  return ({ GENERAL: "Notice", EXAM: "Exam notice", HOLIDAY: "Holiday", EVENT: "Event" } as const)[c];
}

export interface AnnouncementListQuery {
  page: number;
  limit: number;
  status?: "active" | "archived" | "all";
  category?: AnnouncementCategory;
  pinned?: "true" | "false";
  priority?: AnnouncementPriority;
  search?: string;
}

function statusWhere(status: AnnouncementListQuery["status"]): Prisma.AnnouncementWhereInput {
  const now = new Date();
  if (status === "archived") return { OR: [{ isArchived: true }, { expiresAt: { lt: now } }] };
  if (status === "all") return {};
  return { isArchived: false, OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] };
}

function filters(q: AnnouncementListQuery): Prisma.AnnouncementWhereInput[] {
  const and: Prisma.AnnouncementWhereInput[] = [statusWhere(q.status ?? "active")];
  if (q.category) and.push({ category: q.category });
  if (q.pinned) and.push({ isPinned: q.pinned === "true" });
  if (q.priority) and.push({ priority: q.priority });
  if (q.search) and.push({ OR: [{ title: { contains: q.search, mode: "insensitive" } }, { content: { contains: q.search, mode: "insensitive" } }] });
  return and;
}

const ORDER: Prisma.AnnouncementOrderByWithRelationInput[] = [{ isPinned: "desc" }, { pinnedAt: "desc" }, { createdAt: "desc" }];

/** Management list (admin / principal): every announcement of the school. */
export async function listAnnouncements(actor: Actor, q: AnnouncementListQuery) {
  await archiveExpiredAnnouncements(actor.tenantId);
  const where: Prisma.AnnouncementWhereInput = { tenantId: actor.tenantId, AND: filters(q) };
  const [rows, total] = await Promise.all([
    prisma.announcement.findMany({ where, include, orderBy: ORDER, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.announcement.count({ where }),
  ]);
  return { items: rows.map(present), meta: pageMeta(q.page, q.limit, total) };
}

/** Audience filter for a reader (any role). Admin / principal see everything in their school. */
export async function visibilityWhere(
  user: { id: string; role: string; tenantId: string },
  opts: { studentId?: string } = {}
): Promise<Prisma.AnnouncementWhereInput> {
  if (user.role === "ADMIN" || user.role === "PRINCIPAL" || user.role === "SUPER_ADMIN") return { tenantId: user.tenantId };
  const role = user.role as AudienceRole;
  const legacy = legacyAudience([role]);
  const roleMatch: Prisma.AnnouncementWhereInput = {
    OR: [
      { targetRoles: { has: role } },
      { targetRoles: { isEmpty: true }, targetAudience: { in: ["ALL", legacy, "CLASS"] } },
      { postedBy: user.id },
    ],
  };
  let classIds: string[] = [];
  let sectionIds: string[] = [];
  if (role === "STUDENT") {
    const s = await prisma.student.findFirst({ where: { userId: user.id, tenantId: user.tenantId }, select: { classId: true, sectionId: true } });
    if (s) { classIds = [s.classId]; sectionIds = [s.sectionId]; }
  } else if (role === "PARENT") {
    let kids = await prisma.studentParent.findMany({
      where: { parentId: user.id, tenantId: user.tenantId, isDeleted: false },
      select: { studentId: true, student: { select: { classId: true, sectionId: true } } },
    });
    // A parent may narrow the feed to one child (must be their own).
    if (opts.studentId) {
      kids = kids.filter((k) => k.studentId === opts.studentId);
      if (!kids.length) throw ApiError.forbidden("You can only access your own children", "NOT_YOUR_CHILD");
    }
    classIds = kids.map((k) => k.student.classId);
    sectionIds = kids.map((k) => k.student.sectionId);
  } else if (role === "TEACHER") {
    const [subs, t] = await Promise.all([
      prisma.teacherSubject.findMany({ where: { teacherId: user.id, tenantId: user.tenantId, isActive: true }, select: { classId: true, sectionId: true } }),
      prisma.teacher.findFirst({ where: { userId: user.id }, select: { assignedClassId: true, assignedSectionId: true } }),
    ]);
    classIds = subs.map((s) => s.classId).concat(t?.assignedClassId ? [t.assignedClassId] : []);
    sectionIds = subs.map((s) => s.sectionId).concat(t?.assignedSectionId ? [t.assignedSectionId] : []);
  }
  const classMatch: Prisma.AnnouncementWhereInput = {
    OR: [
      { targetClassId: null, targetSectionId: null },
      { targetSectionId: { in: sectionIds } },
      { targetSectionId: null, targetClassId: { in: classIds } },
    ],
  };
  return { tenantId: user.tenantId, AND: [roleMatch, classMatch] };
}

/** Noticeboard feed for any signed-in user (pinned first, archived hidden unless asked for). */
export async function listVisibleAnnouncements(
  user: { id: string; role: string; tenantId: string },
  q: AnnouncementListQuery,
  opts: { studentId?: string } = {}
) {
  await archiveExpiredAnnouncements(user.tenantId);
  const vis = await visibilityWhere(user, opts);
  const where: Prisma.AnnouncementWhereInput = { AND: [vis, ...filters(q)] };
  const [rows, total] = await Promise.all([
    prisma.announcement.findMany({ where, include, orderBy: ORDER, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.announcement.count({ where }),
  ]);
  return { items: rows.map(present), meta: pageMeta(q.page, q.limit, total) };
}

/** One notice, if this user may see it (404 otherwise). */
export async function getVisibleAnnouncement(user: { id: string; role: string; tenantId: string }, id: string) {
  const vis = await visibilityWhere(user);
  const a = await prisma.announcement.findFirst({ where: { id, AND: [vis] }, include });
  if (!a) throw ApiError.notFound("Announcement not found", "ANNOUNCEMENT_NOT_FOUND");
  return present(a);
}

async function load(actor: Actor, id: string) {
  const a = await prisma.announcement.findFirst({ where: { id, tenantId: actor.tenantId }, include });
  if (!a) throw ApiError.notFound("Announcement not found in your school", "ANNOUNCEMENT_NOT_FOUND");
  return a;
}

export async function getAnnouncement(actor: Actor, id: string) {
  return present(await load(actor, id));
}

export async function updateAnnouncement(actor: Actor, id: string, input: Partial<AnnouncementInput>) {
  const current = await load(actor, id);
  const data: Prisma.AnnouncementUncheckedUpdateInput = { updatedBy: actor.id };
  if (input.title !== undefined) data.title = input.title;
  if (input.content !== undefined) data.content = input.content;
  if (input.category !== undefined) data.category = input.category;
  if (input.priority !== undefined) data.priority = input.priority;
  if (input.attachments !== undefined) data.attachments = input.attachments as Prisma.InputJsonValue;
  if (input.isPinned !== undefined) {
    data.isPinned = input.isPinned;
    data.pinnedAt = input.isPinned ? current.pinnedAt ?? new Date() : null;
  }
  if (input.expiresAt !== undefined) {
    data.expiresAt = input.expiresAt;
    if (current.isArchived && current.archivedAt && (!input.expiresAt || input.expiresAt > new Date())) {
      data.isArchived = false;
      data.archivedAt = null;
    }
  }
  let classId = current.targetClassId;
  if (input.classId !== undefined || input.sectionId !== undefined) {
    const t = await assertTarget(actor.tenantId, input.classId ?? null, input.sectionId ?? null);
    data.targetClassId = t.classId;
    data.targetSectionId = t.sectionId;
    classId = t.classId;
  }
  if (input.audience !== undefined) {
    const roles = input.audience === "ALL" ? [] : Array.from(new Set(input.audience));
    data.targetRoles = roles;
    data.targetAudience = legacyAudience(roles, classId);
  }
  await prisma.announcement.update({ where: { id }, data });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "Announcement", entityId: id, event: "ANNOUNCEMENT_UPDATED", meta: { fields: Object.keys(input) } });
  return getAnnouncement(actor, id);
}

export async function setPinned(actor: Actor, id: string, pinned: boolean) {
  await load(actor, id);
  await prisma.announcement.update({ where: { id }, data: { isPinned: pinned, pinnedAt: pinned ? new Date() : null, updatedBy: actor.id } });
  return getAnnouncement(actor, id);
}

export async function setArchived(actor: Actor, id: string, archived: boolean) {
  const a = await load(actor, id);
  const data: Prisma.AnnouncementUncheckedUpdateInput = { isArchived: archived, archivedAt: archived ? new Date() : null, updatedBy: actor.id };
  // Un-archiving an expired notice clears its expiry so it shows again.
  if (!archived && a.expiresAt && a.expiresAt < new Date()) data.expiresAt = null;
  if (archived) { data.isPinned = false; data.pinnedAt = null; }
  await prisma.announcement.update({ where: { id }, data });
  return getAnnouncement(actor, id);
}

export async function deleteAnnouncement(actor: Actor, id: string) {
  await load(actor, id);
  await prisma.announcement.delete({ where: { id } });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.DELETE, entityType: "Announcement", entityId: id, event: "ANNOUNCEMENT_DELETED" });
  return { deleted: true };
}
