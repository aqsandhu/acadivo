/**
 * @file src/modules/super-admin/broadcast.service.ts
 * @description System-wide announcements / notifications / email / SMS from the platform
 * to all schools or a filtered set (schools, cities, provinces, institution types, roles).
 *
 * Every recipient gets a Notification row in THEIR OWN school (tenant), so it appears in
 * their notification history and app. Optionally the announcement is also pinned to each
 * targeted school's noticeboard. A BroadcastLog row keeps the platform-side history.
 */

import { AnnouncementTargetAudience, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { NOT_PLATFORM, writeAudit } from "./platform.helpers";
import { deliverNotifications, Recipient } from "./platform.delivery";
import { SCHOOL_ROLES } from "./platform.constants";
import type { AudienceFilters, CreateAnnouncementInput } from "./super-admin.validator";
import type { Request } from "express";

const MAX_RECIPIENTS = 500_000;

/** Tenants matched by area/type filters (only active, non-deleted schools). */
export function tenantFilter(f: Partial<AudienceFilters>): Prisma.TenantWhereInput {
  const and: Prisma.TenantWhereInput[] = [NOT_PLATFORM, { isDeleted: false, status: "ACTIVE" }];
  const area: Prisma.TenantWhereInput[] = [];
  if (f.tenantIds?.length) area.push({ id: { in: f.tenantIds } });
  if (f.cities?.length) area.push(...f.cities.map((c) => ({ city: { equals: c.trim(), mode: "insensitive" as const } })));
  if (f.provinces?.length) area.push(...f.provinces.map((p) => ({ province: { equals: p, mode: "insensitive" as const } })));
  if (area.length) and.push({ OR: area });
  if (f.types?.length) and.push({ type: { in: f.types } });
  return { AND: and };
}

export async function resolvePlatformAudience(f: Partial<AudienceFilters>): Promise<Recipient[]> {
  const roles = (f.roles?.length ? f.roles : SCHOOL_ROLES) as UserRole[];
  const users = await prisma.user.findMany({
    where: { isActive: true, isDeleted: false, role: { in: roles }, tenant: tenantFilter(f) },
    select: { id: true, tenantId: true, phone: true, email: true, firstName: true },
    take: MAX_RECIPIENTS + 1,
  });
  if (users.length > MAX_RECIPIENTS) throw ApiError.badRequest("Audience too large; narrow the filters", "AUDIENCE_TOO_LARGE");
  return users;
}

export async function previewAudience(f: Partial<AudienceFilters>) {
  const roles = (f.roles?.length ? f.roles : SCHOOL_ROLES) as UserRole[];
  const tWhere = tenantFilter(f);
  const [schools, byRole] = await Promise.all([
    prisma.tenant.count({ where: tWhere }),
    prisma.user.groupBy({
      by: ["role"],
      where: { isActive: true, isDeleted: false, role: { in: roles }, tenant: tWhere },
      _count: { _all: true },
    }),
  ]);
  const counts = Object.fromEntries(byRole.map((r) => [r.role, r._count._all]));
  return { schools, recipients: Object.values(counts).reduce((a, b) => a + b, 0), byRole: counts };
}

function noticeAudience(roles: string[]): { targetAudience: AnnouncementTargetAudience; targetRoles: UserRole[] } {
  if (!roles.length) return { targetAudience: "ALL", targetRoles: [] };
  const single: Record<string, AnnouncementTargetAudience> = { TEACHER: "TEACHERS", STUDENT: "STUDENTS", PARENT: "PARENTS", ADMIN: "ADMIN" };
  if (roles.length === 1 && single[roles[0]]) return { targetAudience: single[roles[0]], targetRoles: roles as UserRole[] };
  return { targetAudience: "ALL", targetRoles: roles as UserRole[] };
}

export async function sendPlatformAnnouncement(input: CreateAnnouncementInput, senderId: string, req?: Request) {
  const recipients = await resolvePlatformAudience(input.filters);
  if (!recipients.length) throw ApiError.badRequest("No users match these filters", "EMPTY_AUDIENCE");

  const log = await prisma.broadcastLog.create({
    data: {
      tenantId: null,
      senderId,
      senderRole: "SUPER_ADMIN",
      title: input.title,
      body: input.body,
      type: "ANNOUNCEMENT",
      priority: input.priority,
      channels: input.channels,
      audience: { ...input.filters, postToNoticeboard: input.postToNoticeboard } as Prisma.InputJsonValue,
      recipientCount: 0,
    },
  });

  const result = await deliverNotifications({
    recipients,
    title: input.title,
    body: input.body,
    type: "ANNOUNCEMENT",
    priority: input.priority,
    senderId,
    channels: input.channels,
    data: { kind: "platform_announcement", broadcastId: log.id, from: "Acadivo" },
  });

  let noticesPosted = 0;
  if (input.postToNoticeboard) {
    const tenantIds = [...new Set(recipients.map((r) => r.tenantId))];
    const audience = noticeAudience(input.filters.roles);
    const res = await prisma.announcement.createMany({
      data: tenantIds.map((tenantId) => ({
        tenantId,
        postedBy: senderId,
        title: input.title,
        content: input.body,
        priority: input.priority,
        category: input.category,
        targetAudience: audience.targetAudience,
        targetRoles: audience.targetRoles,
        isPinned: input.priority === "HIGH" || input.priority === "URGENT",
        pinnedAt: input.priority === "HIGH" || input.priority === "URGENT" ? new Date() : null,
        createdBy: senderId,
      })),
    });
    noticesPosted = res.count;
  }

  const updated = await prisma.broadcastLog.update({
    where: { id: log.id },
    data: { recipientCount: result.recipientCount, smsCount: result.smsQueued, emailCount: result.emailQueued },
  });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "CREATE", entityType: "PlatformAnnouncement", entityId: log.id, newValues: { recipients: result.recipientCount, channels: input.channels } });
  return { broadcast: updated, delivery: result, noticesPosted, schools: new Set(recipients.map((r) => r.tenantId)).size };
}

export async function listPlatformBroadcasts(page: number, limit: number) {
  const where: Prisma.BroadcastLogWhereInput = { tenantId: null };
  const [total, rows] = await Promise.all([
    prisma.broadcastLog.count({ where }),
    prisma.broadcastLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
  ]);
  const senders = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.senderId))] } },
    select: { id: true, uniqueId: true, firstName: true, lastName: true },
  });
  const byId = new Map(senders.map((s) => [s.id, s]));
  return { items: rows.map((r) => ({ ...r, sender: byId.get(r.senderId) ?? null })), total };
}
