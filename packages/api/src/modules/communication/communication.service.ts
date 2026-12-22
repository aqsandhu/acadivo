// ─────────────────────────────────────────────
// Communication service — direct messaging, contacts, announcements
// (noticeboard) and scoped broadcast notifications.
// ─────────────────────────────────────────────

import { MessageType, NotificationPriority, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  PageQuery,
  canStartConversation,
  getParentChildIds,
  getParentIdsOfStudents,
  getStudentTeachers,
  getTeacherScopes,
  getTeacherStudentIds,
  scopeCovers,
  studentWhereForScopes,
  userBrief,
} from "./access";
import { notifyUsers } from "./notify.adapter";
import { emitMessagesRead, emitToUser, emitToUsers, SOCKET_EVENTS } from "./realtime.adapter";

const STAFF: UserRole[] = ["PRINCIPAL", "ADMIN"];

export interface Attachment {
  url: string;
  name: string;
  mimeType?: string;
  size?: number;
}

// ═══════════════════════════════════════════════
// Contacts
// ═══════════════════════════════════════════════

export async function listContacts(
  actor: Actor,
  opts: { search?: string; role?: UserRole },
  page: PageQuery
) {
  const { tenantId, userId, role } = actor;
  let scope: Prisma.UserWhereInput;

  if (STAFF.includes(role)) {
    scope = {};
  } else if (role === "TEACHER") {
    const studentIds = await getTeacherStudentIds(userId, tenantId);
    const parentIds = await getParentIdsOfStudents(studentIds, tenantId);
    scope = { OR: [{ role: { in: ["PRINCIPAL", "ADMIN", "TEACHER"] } }, { id: { in: [...studentIds, ...parentIds] } }] };
  } else if (role === "STUDENT") {
    const teachers = await getStudentTeachers(userId, tenantId);
    scope = { OR: [{ role: { in: ["PRINCIPAL", "ADMIN"] } }, { id: { in: teachers.map((t) => t.id) } }] };
  } else if (role === "PARENT") {
    const children = await getParentChildIds(userId, tenantId);
    const teacherIds = new Set<string>();
    for (const c of children) for (const t of await getStudentTeachers(c, tenantId)) teacherIds.add(t.id);
    scope = { OR: [{ role: { in: ["PRINCIPAL", "ADMIN"] } }, { id: { in: Array.from(teacherIds) } }] };
  } else {
    throw ApiError.forbidden("Messaging is not available for this role", "MESSAGING_FORBIDDEN");
  }

  const where: Prisma.UserWhereInput = {
    tenantId,
    isActive: true,
    isDeleted: false,
    id: { not: userId },
    role: opts.role ? opts.role : { not: "SUPER_ADMIN" },
    AND: [
      scope,
      opts.search
        ? {
            OR: [
              { firstName: { contains: opts.search, mode: "insensitive" } },
              { lastName: { contains: opts.search, mode: "insensitive" } },
              { uniqueId: { contains: opts.search, mode: "insensitive" } },
            ],
          }
        : {},
    ],
  };
  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userBrief,
      orderBy: [{ role: "asc" }, { firstName: "asc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.user.count({ where }),
  ]);
  return { items, total };
}

// ═══════════════════════════════════════════════
// Conversations
// ═══════════════════════════════════════════════

async function loadReceiver(actor: Actor, receiverId: string) {
  const receiver = await prisma.user.findFirst({
    where: { id: receiverId, tenantId: actor.tenantId, isActive: true, isDeleted: false },
    select: { id: true, role: true, tenantId: true },
  });
  if (!receiver) throw ApiError.notFound("Recipient not found in your school", "RECIPIENT_NOT_FOUND");
  return receiver;
}

async function findDirect(tenantId: string, a: string, b: string, client: Prisma.TransactionClient | typeof prisma = prisma) {
  return client.conversation.findFirst({
    where: {
      tenantId,
      type: "DIRECT",
      isDeleted: false,
      AND: [{ members: { some: { userId: a, isDeleted: false } } }, { members: { some: { userId: b, isDeleted: false } } }],
    },
    select: { id: true },
  });
}

/** Get or create the DIRECT conversation between the actor and another user. */
export async function getOrCreateDirect(actor: Actor, participantId: string): Promise<{ id: string; created: boolean }> {
  if (participantId === actor.userId) throw ApiError.badRequest("You cannot message yourself", "SELF_MESSAGE");
  const receiver = await loadReceiver(actor, participantId);

  const existing = await findDirect(actor.tenantId, actor.userId, receiver.id);
  if (existing) return { id: existing.id, created: false };

  if (!(await canStartConversation(actor, receiver))) {
    throw ApiError.forbidden("You are not allowed to message this person", "MESSAGING_NOT_ALLOWED");
  }

  const [x, y] = [actor.userId, receiver.id].sort();
  return prisma.$transaction(async (tx) => {
    // Serialize concurrent creation for the same pair.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`dm:${x}:${y}`}))`;
    const again = await findDirect(actor.tenantId, x, y, tx);
    if (again) return { id: again.id, created: false };
    const conv = await tx.conversation.create({
      data: {
        tenantId: actor.tenantId,
        type: "DIRECT",
        createdBy: actor.userId,
        members: {
          create: [
            { tenantId: actor.tenantId, userId: actor.userId, role: "MEMBER", createdBy: actor.userId },
            { tenantId: actor.tenantId, userId: receiver.id, role: "MEMBER", createdBy: actor.userId },
          ],
        },
      },
      select: { id: true },
    });
    return { id: conv.id, created: true };
  });
}

async function assertMember(actor: Actor, conversationId: string) {
  const member = await prisma.conversationMember.findFirst({
    where: { conversationId, userId: actor.userId, tenantId: actor.tenantId, isDeleted: false, leftAt: null },
    include: { conversation: { select: { id: true, type: true, isDeleted: true } } },
  });
  if (!member || member.conversation.isDeleted) throw ApiError.notFound("Conversation not found", "CONVERSATION_NOT_FOUND");
  return member;
}

function shapeConversation(
  conv: {
    id: string;
    type: string;
    title: string | null;
    lastMessageAt: Date | null;
    lastMessagePreview: string | null;
    createdAt: Date;
    members: { userId: string | null; unreadCount: number; lastReadAt: Date | null; user: any }[];
  },
  me: string
) {
  const mine = conv.members.find((m) => m.userId === me);
  const others = conv.members.filter((m) => m.userId !== me).map((m) => m.user).filter(Boolean);
  return {
    id: conv.id,
    type: conv.type,
    title: conv.title,
    participant: conv.type === "DIRECT" ? others[0] ?? null : null,
    participants: others,
    lastMessageAt: conv.lastMessageAt,
    lastMessagePreview: conv.lastMessagePreview,
    unreadCount: mine?.unreadCount ?? 0,
    lastReadAt: mine?.lastReadAt ?? null,
    createdAt: conv.createdAt,
  };
}

const conversationInclude = {
  members: {
    where: { isDeleted: false },
    select: { userId: true, unreadCount: true, lastReadAt: true, user: { select: userBrief } },
  },
} satisfies Prisma.ConversationInclude;

export async function listConversations(actor: Actor, opts: { search?: string }, page: PageQuery) {
  const where: Prisma.ConversationWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    members: { some: { userId: actor.userId, isDeleted: false, leftAt: null } },
    ...(opts.search
      ? {
          AND: [
            {
              members: {
                some: {
                  userId: { not: actor.userId },
                  user: {
                    OR: [
                      { firstName: { contains: opts.search, mode: "insensitive" } },
                      { lastName: { contains: opts.search, mode: "insensitive" } },
                      { uniqueId: { contains: opts.search, mode: "insensitive" } },
                    ],
                  },
                },
              },
            },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      include: conversationInclude,
      orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.conversation.count({ where }),
  ]);
  const unread = await unreadByConversation(actor, rows.map((r) => r.id));
  return { items: rows.map((c) => ({ ...shapeConversation(c, actor.userId), unreadCount: unread.get(c.id) ?? 0 })), total };
}

/** Unread = messages addressed to me that I have not read (same rule as the socket read path). */
async function unreadByConversation(actor: Actor, conversationIds: string[]) {
  const map = new Map<string, number>();
  if (conversationIds.length === 0) return map;
  const rows = await prisma.message.groupBy({
    by: ["conversationId"],
    where: { conversationId: { in: conversationIds }, tenantId: actor.tenantId, receiverId: actor.userId, isRead: false, isDeleted: false },
    _count: { _all: true },
  });
  for (const r of rows) if (r.conversationId) map.set(r.conversationId, r._count._all);
  return map;
}

export async function getConversation(actor: Actor, conversationId: string) {
  await assertMember(actor, conversationId);
  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, tenantId: actor.tenantId, isDeleted: false },
    include: conversationInclude,
  });
  if (!conv) throw ApiError.notFound("Conversation not found", "CONVERSATION_NOT_FOUND");
  const unread = await unreadByConversation(actor, [conv.id]);
  return { ...shapeConversation(conv, actor.userId), unreadCount: unread.get(conv.id) ?? 0 };
}

const messageSelect = {
  id: true,
  conversationId: true,
  senderId: true,
  receiverId: true,
  content: true,
  attachments: true,
  messageType: true,
  isRead: true,
  readAt: true,
  replyToId: true,
  isDeleted: true,
  createdAt: true,
  sender: { select: userBrief },
  replyTo: { select: { id: true, content: true, senderId: true, isDeleted: true } },
} satisfies Prisma.MessageSelect;

function shapeMessage<T extends { isDeleted: boolean; content: string; attachments: unknown; replyTo?: any }>(m: T) {
  if (!m.isDeleted) return m;
  return { ...m, content: "", attachments: null };
}

export async function getHistory(actor: Actor, conversationId: string, page: PageQuery, before?: Date) {
  await assertMember(actor, conversationId);
  const where: Prisma.MessageWhereInput = {
    conversationId,
    tenantId: actor.tenantId,
    ...(before ? { createdAt: { lt: before } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.message.findMany({
      where,
      select: messageSelect,
      orderBy: { createdAt: "desc" },
      skip: before ? 0 : page.skip,
      take: page.limit,
    }),
    prisma.message.count({ where }),
  ]);
  return { items: rows.map(shapeMessage), total };
}

function previewOf(content: string, attachments?: Attachment[]) {
  if (content) return content.length > 120 ? `${content.slice(0, 117)}...` : content;
  if (attachments?.length) return `📎 ${attachments[0].name}`;
  return "";
}

export async function sendMessage(
  actor: Actor,
  conversationId: string,
  input: { content: string; attachments?: Attachment[]; messageType?: MessageType; replyToId?: string }
) {
  await assertMember(actor, conversationId);
  const members = await prisma.conversationMember.findMany({
    where: { conversationId, isDeleted: false, leftAt: null, userId: { not: null } },
    select: { userId: true },
  });
  const recipientIds = members.map((m) => m.userId!).filter((id) => id !== actor.userId);
  if (recipientIds.length === 0) throw ApiError.badRequest("Conversation has no other participants", "NO_RECIPIENTS");
  const pendingUnread = await prisma.message.groupBy({
    by: ["receiverId"],
    where: { conversationId, receiverId: { in: recipientIds }, isRead: false, isDeleted: false },
    _count: { _all: true },
  });
  const recipients = recipientIds.map((id) => ({ id, unread: pendingUnread.find((p) => p.receiverId === id)?._count._all ?? 0 }));

  if (input.replyToId) {
    const target = await prisma.message.findFirst({
      where: { id: input.replyToId, conversationId, tenantId: actor.tenantId },
      select: { id: true },
    });
    if (!target) throw ApiError.badRequest("Replied message is not in this conversation", "INVALID_REPLY");
  }

  const messageType: MessageType =
    input.messageType ??
    (input.attachments?.length
      ? input.attachments.every((a) => (a.mimeType ?? "").startsWith("image/"))
        ? "IMAGE"
        : "FILE"
      : "TEXT");
  const now = new Date();

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        tenantId: actor.tenantId,
        conversationId,
        senderId: actor.userId,
        receiverId: recipients.length === 1 ? recipients[0].id : null,
        content: input.content ?? "",
        attachments: input.attachments?.length ? (input.attachments as unknown as Prisma.InputJsonValue) : undefined,
        messageType,
        replyToId: input.replyToId ?? null,
      },
      select: messageSelect,
    });
    await tx.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: now, lastMessagePreview: previewOf(input.content, input.attachments), updatedBy: actor.userId },
    });
    await tx.conversationMember.updateMany({
      where: { conversationId, userId: actor.userId },
      data: { lastReadAt: now, unreadCount: 0 },
    });
    return created;
  });

  const payload = { ...message, conversationId };
  emitToUsers(recipients.map((r) => r.id), SOCKET_EVENTS.MESSAGE_NEW, payload);
  emitToUser(actor.userId, SOCKET_EVENTS.MESSAGE_NEW, payload); // sync sender's other devices

  // Push/in-app notice once per unread burst (avoids one notification per chat line).
  const fresh = recipients.filter((r) => r.unread === 0).map((r) => r.id);
  if (fresh.length) {
    const sender = message.sender;
    await notifyUsers({
      tenantId: actor.tenantId,
      userIds: fresh,
      title: `New message from ${sender.firstName} ${sender.lastName}`.trim(),
      body: previewOf(input.content, input.attachments),
      type: "MESSAGE",
      senderId: actor.userId,
      data: { kind: "MESSAGE", conversationId, messageId: message.id },
    });
  }
  return message;
}

export async function sendDirect(
  actor: Actor,
  input: { receiverId: string; content: string; attachments?: Attachment[]; messageType?: MessageType; replyToId?: string }
) {
  const conv = await getOrCreateDirect(actor, input.receiverId);
  const message = await sendMessage(actor, conv.id, input);
  return { conversationId: conv.id, message };
}

/** Mark every unread message addressed to me in a conversation as read. */
export async function markConversationRead(actor: Actor, conversationId: string) {
  await assertMember(actor, conversationId);
  const unread = await prisma.message.findMany({
    where: { conversationId, tenantId: actor.tenantId, receiverId: actor.userId, isRead: false, isDeleted: false },
    select: { id: true, senderId: true, conversationId: true },
  });
  const readAt = new Date();
  await prisma.$transaction([
    prisma.message.updateMany({
      where: { id: { in: unread.map((m) => m.id) }, receiverId: actor.userId, isRead: false },
      data: { isRead: true, readAt },
    }),
    prisma.conversationMember.updateMany({
      where: { conversationId, userId: actor.userId },
      data: { unreadCount: 0, lastReadAt: readAt },
    }),
  ]);
  emitMessagesRead(actor.userId, unread, readAt);
  return { conversationId, markedRead: unread.length, messageIds: unread.map((m) => m.id), readAt };
}

export async function markMessageRead(actor: Actor, messageId: string) {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, tenantId: actor.tenantId, isDeleted: false },
    select: { id: true, conversationId: true, senderId: true, receiverId: true, isRead: true, readAt: true },
  });
  if (!msg || !msg.conversationId) throw ApiError.notFound("Message not found", "MESSAGE_NOT_FOUND");
  await assertMember(actor, msg.conversationId);
  if (msg.receiverId !== actor.userId) throw ApiError.badRequest("Only the recipient can mark a message as read", "NOT_RECIPIENT");
  if (msg.isRead) return { messageId, readAt: msg.readAt };

  const readAt = new Date();
  await prisma.message.update({ where: { id: messageId }, data: { isRead: true, readAt } });
  await prisma.conversationMember.updateMany({
    where: { conversationId: msg.conversationId, userId: actor.userId },
    data: { lastReadAt: readAt },
  });
  emitMessagesRead(actor.userId, [{ id: msg.id, senderId: msg.senderId, conversationId: msg.conversationId }], readAt);
  return { messageId, readAt };
}

export async function deleteMessage(actor: Actor, messageId: string) {
  const msg = await prisma.message.findFirst({
    where: { id: messageId, tenantId: actor.tenantId, isDeleted: false },
    select: { id: true, senderId: true, conversationId: true },
  });
  if (!msg) throw ApiError.notFound("Message not found", "MESSAGE_NOT_FOUND");
  if (msg.senderId !== actor.userId) throw ApiError.forbidden("You can only delete your own messages", "NOT_MESSAGE_OWNER");
  await prisma.message.update({ where: { id: messageId }, data: { isDeleted: true, deletedAt: new Date() } });
  if (msg.conversationId) {
    const members = await prisma.conversationMember.findMany({
      where: { conversationId: msg.conversationId, isDeleted: false },
      select: { userId: true },
    });
    emitToUsers(
      members.map((m) => m.userId).filter((x): x is string => !!x),
      SOCKET_EVENTS.MESSAGE_DELETED,
      { conversationId: msg.conversationId, messageId }
    );
  }
  return { id: messageId, deleted: true };
}

export async function unreadCounts(actor: Actor) {
  const rows = await prisma.message.groupBy({
    by: ["conversationId"],
    where: {
      tenantId: actor.tenantId,
      receiverId: actor.userId,
      isRead: false,
      isDeleted: false,
      conversation: { isDeleted: false, members: { some: { userId: actor.userId, isDeleted: false, leftAt: null } } },
    },
    _count: { _all: true },
  });
  return { messages: rows.reduce((n, r) => n + r._count._all, 0), conversations: rows.length };
}

// ═══════════════════════════════════════════════
// Announcements (noticeboard)
// ═══════════════════════════════════════════════

const announcementInclude = {
  postedByUser: { select: userBrief },
  targetClass: { select: { id: true, name: true, grade: true } },
  targetSection: { select: { id: true, name: true } },
} satisfies Prisma.AnnouncementInclude;

async function announcementVisibility(actor: Actor, studentId?: string): Promise<Prisma.AnnouncementWhereInput> {
  const { role, userId, tenantId } = actor;
  if (STAFF.includes(role)) return {};

  const classTargets = (pairs: { classId: string; sectionId: string | null }[]): Prisma.AnnouncementWhereInput[] =>
    pairs.map((p) => ({
      targetAudience: "CLASS",
      targetClassId: p.classId,
      ...(p.sectionId ? { OR: [{ targetSectionId: null }, { targetSectionId: p.sectionId }] } : {}),
    }));

  if (role === "TEACHER") {
    const scopes = await getTeacherScopes(userId, tenantId);
    return {
      OR: [
        { targetAudience: { in: ["ALL", "TEACHERS"] } },
        { postedBy: userId },
        ...scopes.map((s) => ({ targetAudience: "CLASS" as const, targetClassId: s.classId })),
      ],
    };
  }
  if (role === "STUDENT") {
    const s = await prisma.student.findFirst({ where: { userId, tenantId, isDeleted: false }, select: { classId: true, sectionId: true } });
    return {
      OR: [{ targetAudience: { in: ["ALL", "STUDENTS"] } }, ...(s ? classTargets([s]) : [])],
    };
  }
  if (role === "PARENT") {
    let children = await getParentChildIds(userId, tenantId);
    if (studentId) {
      if (!children.includes(studentId)) throw ApiError.forbidden("You can only access your own children", "NOT_YOUR_CHILD");
      children = [studentId];
    }
    const kids = await prisma.student.findMany({
      where: { userId: { in: children }, tenantId, isDeleted: false },
      select: { classId: true, sectionId: true },
    });
    return { OR: [{ targetAudience: { in: ["ALL", "PARENTS"] } }, ...classTargets(kids)] };
  }
  return { id: { in: [] } };
}

export async function listAnnouncements(
  actor: Actor,
  opts: { archived?: boolean; pinned?: boolean; search?: string; studentId?: string; priority?: string },
  page: PageQuery
) {
  const now = new Date();
  const visibility = await announcementVisibility(actor, opts.studentId);
  const where: Prisma.AnnouncementWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    AND: [
      visibility,
      opts.archived ? { expiresAt: { lte: now } } : { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      opts.pinned !== undefined ? { isPinned: opts.pinned } : {},
      opts.priority ? { priority: opts.priority as any } : {},
      opts.search
        ? { OR: [{ title: { contains: opts.search, mode: "insensitive" } }, { content: { contains: opts.search, mode: "insensitive" } }] }
        : {},
    ],
  };
  const [items, total] = await Promise.all([
    prisma.announcement.findMany({
      where,
      include: announcementInclude,
      orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.announcement.count({ where }),
  ]);
  return { items, total };
}

export async function getAnnouncement(actor: Actor, id: string) {
  const visibility = await announcementVisibility(actor);
  const a = await prisma.announcement.findFirst({
    where: { id, tenantId: actor.tenantId, isDeleted: false, AND: [visibility] },
    include: announcementInclude,
  });
  if (!a) throw ApiError.notFound("Announcement not found", "ANNOUNCEMENT_NOT_FOUND");
  return a;
}

async function audienceUserIds(
  tenantId: string,
  audience: string,
  targetClassId?: string | null,
  targetSectionId?: string | null
): Promise<string[]> {
  const usersByRole = async (roles: UserRole[]) =>
    (
      await prisma.user.findMany({
        where: { tenantId, isActive: true, isDeleted: false, role: { in: roles } },
        select: { id: true },
      })
    ).map((u) => u.id);
  switch (audience) {
    case "ALL":
      return usersByRole(["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"]);
    case "TEACHERS":
      return usersByRole(["TEACHER"]);
    case "STUDENTS":
      return usersByRole(["STUDENT"]);
    case "PARENTS":
      return usersByRole(["PARENT"]);
    case "ADMIN":
      return usersByRole(["ADMIN", "PRINCIPAL"]);
    case "CLASS": {
      if (!targetClassId) return [];
      const students = await prisma.student.findMany({
        where: { tenantId, classId: targetClassId, isDeleted: false, status: "ACTIVE", ...(targetSectionId ? { sectionId: targetSectionId } : {}) },
        select: { userId: true },
      });
      const ids = students.map((s) => s.userId);
      return [...ids, ...(await getParentIdsOfStudents(ids, tenantId))];
    }
    default:
      return [];
  }
}

async function assertClassTarget(actor: Actor, classId?: string | null, sectionId?: string | null) {
  if (!classId) return;
  const cls = await prisma.class.findFirst({ where: { id: classId, tenantId: actor.tenantId, isDeleted: false }, select: { id: true } });
  if (!cls) throw ApiError.badRequest("Class not found in your school", "CLASS_NOT_FOUND");
  if (sectionId) {
    const sec = await prisma.section.findFirst({ where: { id: sectionId, classId, tenantId: actor.tenantId, isDeleted: false }, select: { id: true } });
    if (!sec) throw ApiError.badRequest("Section not found in this class", "SECTION_NOT_FOUND");
  }
  if (actor.role === "TEACHER") {
    const scopes = await getTeacherScopes(actor.userId, actor.tenantId);
    const ok = sectionId ? scopeCovers(scopes, classId, sectionId) : scopes.some((s) => s.classId === classId);
    if (!ok) throw ApiError.forbidden("You can only post to your own classes", "NOT_YOUR_CLASS");
  }
}

export async function createAnnouncement(
  actor: Actor,
  input: {
    title: string;
    content: string;
    priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    targetAudience?: "ALL" | "TEACHERS" | "STUDENTS" | "PARENTS" | "ADMIN" | "CLASS";
    targetClassId?: string | null;
    targetSectionId?: string | null;
    isPinned?: boolean;
    expiresAt?: Date | null;
    attachments?: Attachment[];
    notify?: boolean;
  }
) {
  const audience = input.targetAudience ?? "ALL";
  if (actor.role === "TEACHER") {
    if (audience !== "CLASS") throw ApiError.forbidden("Teachers can only post class announcements", "TEACHER_CLASS_ONLY");
    if (input.isPinned) throw ApiError.forbidden("Only the principal or administration can pin notices", "PIN_FORBIDDEN");
  }
  const classId = audience === "CLASS" ? input.targetClassId ?? null : null;
  const sectionId = audience === "CLASS" ? input.targetSectionId ?? null : null;
  await assertClassTarget(actor, classId, sectionId);

  const created = await prisma.announcement.create({
    data: {
      tenantId: actor.tenantId,
      postedBy: actor.userId,
      createdBy: actor.userId,
      title: input.title,
      content: input.content,
      priority: input.priority ?? "NORMAL",
      targetAudience: audience,
      targetClassId: classId,
      targetSectionId: sectionId,
      isPinned: input.isPinned ?? false,
      expiresAt: input.expiresAt ?? null,
      attachments: input.attachments?.length ? (input.attachments as unknown as Prisma.InputJsonValue) : undefined,
    },
    include: announcementInclude,
  });

  let notified = 0;
  if (input.notify !== false) {
    const ids = (await audienceUserIds(actor.tenantId, audience, classId, sectionId)).filter((id) => id !== actor.userId);
    notified = await notifyUsers({
      tenantId: actor.tenantId,
      userIds: ids,
      title: input.title,
      body: input.content.length > 200 ? `${input.content.slice(0, 197)}...` : input.content,
      type: "ANNOUNCEMENT",
      priority: input.priority ?? "NORMAL",
      senderId: actor.userId,
      data: { kind: "ANNOUNCEMENT", announcementId: created.id },
    });
    emitToUsers(ids, SOCKET_EVENTS.ANNOUNCEMENT_NEW, { id: created.id, title: created.title, priority: created.priority, isPinned: created.isPinned });
  }
  return { ...created, notifiedCount: notified };
}

async function loadEditable(actor: Actor, id: string) {
  const a = await prisma.announcement.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!a) throw ApiError.notFound("Announcement not found", "ANNOUNCEMENT_NOT_FOUND");
  if (!STAFF.includes(actor.role) && a.postedBy !== actor.userId) {
    throw ApiError.forbidden("You can only change your own announcements", "NOT_ANNOUNCEMENT_OWNER");
  }
  return a;
}

export async function updateAnnouncement(
  actor: Actor,
  id: string,
  input: {
    title?: string;
    content?: string;
    priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    isPinned?: boolean;
    expiresAt?: Date | null;
    attachments?: Attachment[];
  }
) {
  await loadEditable(actor, id);
  if (input.isPinned !== undefined && !STAFF.includes(actor.role)) {
    throw ApiError.forbidden("Only the principal or administration can pin notices", "PIN_FORBIDDEN");
  }
  return prisma.announcement.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      ...(input.attachments !== undefined ? { attachments: input.attachments as unknown as Prisma.InputJsonValue } : {}),
      updatedBy: actor.userId,
    },
    include: announcementInclude,
  });
}

export async function pinAnnouncement(actor: Actor, id: string, isPinned: boolean) {
  await loadEditable(actor, id);
  return prisma.announcement.update({ where: { id }, data: { isPinned, updatedBy: actor.userId }, include: announcementInclude });
}

export async function deleteAnnouncement(actor: Actor, id: string) {
  await loadEditable(actor, id);
  await prisma.announcement.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  return { id, deleted: true };
}

// ═══════════════════════════════════════════════
// Broadcast notifications (individual or collective)
// ═══════════════════════════════════════════════

export interface BroadcastInput {
  title: string;
  body: string;
  priority?: NotificationPriority;
  userIds?: string[];
  roles?: UserRole[];
  classId?: string;
  sectionId?: string;
  data?: Record<string, unknown>;
}

async function resolveRecipients(actor: Actor, input: BroadcastInput): Promise<string[]> {
  const { tenantId, userId, role } = actor;

  if (role === "TEACHER") {
    if (input.roles?.some((r) => r !== "STUDENT" && r !== "PARENT")) {
      throw ApiError.forbidden("Teachers can notify only their students and those students' parents", "TEACHER_AUDIENCE");
    }
    if (input.classId) await assertClassTarget(actor, input.classId, input.sectionId);
    const studentIds = await getTeacherStudentIds(userId, tenantId, { classId: input.classId, sectionId: input.sectionId });
    const parentIds = await getParentIdsOfStudents(studentIds, tenantId);
    if (input.userIds) {
      const allowed = new Set([...studentIds, ...parentIds]);
      const denied = input.userIds.filter((id) => !allowed.has(id));
      if (denied.length) {
        throw new ApiError("Some recipients are not your students or their parents", 403, true, "RECIPIENT_NOT_ALLOWED", {
          userIds: denied,
        });
      }
      return input.userIds;
    }
    const roles = input.roles ?? [];
    return [...(roles.includes("STUDENT") ? studentIds : []), ...(roles.includes("PARENT") ? parentIds : [])];
  }

  if (!STAFF.includes(role)) throw ApiError.forbidden("You cannot send notifications", "NOTIFY_FORBIDDEN");

  if (input.userIds) {
    const found = await prisma.user.findMany({
      where: { id: { in: input.userIds }, tenantId, isActive: true, isDeleted: false, role: { not: "SUPER_ADMIN" } },
      select: { id: true },
    });
    const ok = new Set(found.map((u) => u.id));
    const missing = input.userIds.filter((id) => !ok.has(id));
    if (missing.length) {
      throw new ApiError("Some recipients were not found in your school", 404, true, "RECIPIENT_NOT_FOUND", { userIds: missing });
    }
    return input.userIds;
  }

  await assertClassTarget(actor, input.classId, input.sectionId);
  const roles = input.roles ?? [];
  const ids: string[] = [];
  const classFilter = input.classId ? { classId: input.classId, ...(input.sectionId ? { sectionId: input.sectionId } : {}) } : null;
  let studentIds: string[] | null = null;
  const students = async () => {
    if (studentIds) return studentIds;
    studentIds = (
      await prisma.student.findMany({
        where: { tenantId, isDeleted: false, status: "ACTIVE", ...(classFilter ?? {}) },
        select: { userId: true },
      })
    ).map((s) => s.userId);
    return studentIds;
  };
  for (const r of roles) {
    if (r === "STUDENT") ids.push(...(await students()));
    else if (r === "PARENT") {
      if (classFilter) ids.push(...(await getParentIdsOfStudents(await students(), tenantId)));
      else
        ids.push(
          ...(await prisma.user.findMany({ where: { tenantId, role: "PARENT", isActive: true, isDeleted: false }, select: { id: true } })).map(
            (u) => u.id
          )
        );
    } else if (r === "TEACHER" && classFilter) {
      const links = await prisma.teacherSubject.findMany({
        where: { tenantId, isActive: true, isDeleted: false, ...classFilter },
        select: { teacherId: true },
      });
      const ct = await prisma.teacher.findMany({
        where: { tenantId, isDeleted: false, assignedClassId: input.classId },
        select: { userId: true },
      });
      ids.push(...links.map((l) => l.teacherId), ...ct.map((t) => t.userId));
    } else {
      ids.push(
        ...(await prisma.user.findMany({ where: { tenantId, role: r, isActive: true, isDeleted: false }, select: { id: true } })).map((u) => u.id)
      );
    }
  }
  return ids;
}

export async function broadcast(actor: Actor, input: BroadcastInput) {
  const recipients = Array.from(new Set(await resolveRecipients(actor, input))).filter((id) => id !== actor.userId);
  if (recipients.length === 0) throw ApiError.badRequest("No recipients matched your selection", "NO_RECIPIENTS");
  const sent = await notifyUsers({
    tenantId: actor.tenantId,
    userIds: recipients,
    title: input.title,
    body: input.body,
    type: "ANNOUNCEMENT",
    priority: input.priority ?? "NORMAL",
    senderId: actor.userId,
    data: { ...(input.data ?? {}), kind: "BROADCAST", fromRole: actor.role },
  });
  return { recipients: recipients.length, sent };
}
