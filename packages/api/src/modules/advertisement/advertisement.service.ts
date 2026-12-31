/**
 * @file src/modules/advertisement/advertisement.service.ts
 * @description Platform advertisements.
 *
 *  Admin (ADS_MANAGE): create any kind of ad (image / video / text, link + call to action),
 *  target it by area (provinces, cities, specific schools), institution type and audience
 *  roles, publish it (targeted users get an ADVERTISEMENT notification that opens the Ads
 *  page), pause / archive, and read impression & click statistics.
 *
 *  Users: GET feed of the ads that target them, shown ONLY on the separate Ads/Offers page.
 *  Ads are never returned by any daily-work endpoint.
 */

import { Advertisement, AdStatus, AdTargetAudience, Prisma, TenantType, UserRole } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { deliverNotifications } from "../super-admin/platform.delivery";
import { resolvePlatformAudience, previewAudience } from "../super-admin/broadcast.service";
import { INCLUDING_DELETED, writeAudit } from "../super-admin/platform.helpers";
import { SCHOOL_TIMEZONE } from "../academic-common/dates";
import type { AdminListQuery, AdTargeting, CreateAdInput, UpdateAdInput } from "./advertisement.validator";

const DAY = 86400000;
const ROLE_TO_AUDIENCE: Record<string, AdTargetAudience> = {
  STUDENT: "STUDENTS",
  PARENT: "PARENTS",
  TEACHER: "TEACHERS",
  PRINCIPAL: "PRINCIPALS",
  ADMIN: "ADMIN",
};
const AUDIENCE_TO_ROLE: Record<string, UserRole> = {
  STUDENTS: "STUDENT",
  PARENTS: "PARENT",
  TEACHERS: "TEACHER",
  PRINCIPALS: "PRINCIPAL",
  ADMIN: "ADMIN",
};

function jsonStrings(v: Prisma.JsonValue | null | undefined): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p.filter((x) => typeof x === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Effective role targeting (new targetRoles, else the legacy single targetAudience). */
export function adRoles(ad: Pick<Advertisement, "targetRoles" | "targetAudience">): UserRole[] {
  if (ad.targetRoles.length) return ad.targetRoles;
  if (ad.targetAudience !== "ALL" && AUDIENCE_TO_ROLE[ad.targetAudience]) return [AUDIENCE_TO_ROLE[ad.targetAudience]];
  return [];
}

export function targetingOf(ad: Advertisement): AdTargeting {
  return {
    targetRoles: adRoles(ad) as AdTargeting["targetRoles"],
    targetProvinces: ad.targetProvinces as AdTargeting["targetProvinces"],
    targetCities: jsonStrings(ad.targetCities),
    targetTenantIds: ad.targetTenantIds,
    targetSchoolTypes: jsonStrings(ad.targetSchoolTypes) as AdTargeting["targetSchoolTypes"],
  };
}

export interface ViewerContext {
  role: string;
  tenantId: string | null;
  city?: string | null;
  province?: string | null;
  type?: TenantType | null;
}

const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();

/** Does this ad target this viewer? (area = schools ∪ provinces ∪ cities; type and role are AND filters) */
export function adMatchesViewer(ad: Advertisement, v: ViewerContext): boolean {
  if (v.role === "SUPER_ADMIN") return true; // preview
  const t = targetingOf(ad);
  if (t.targetRoles.length && !t.targetRoles.includes(v.role as any)) return false;
  const hasArea = t.targetTenantIds.length || t.targetProvinces.length || t.targetCities.length;
  if (hasArea) {
    const inArea =
      (!!v.tenantId && t.targetTenantIds.includes(v.tenantId)) ||
      t.targetProvinces.some((p) => norm(p) === norm(v.province)) ||
      t.targetCities.some((c) => norm(c) === norm(v.city));
    if (!inArea) return false;
  }
  if (t.targetSchoolTypes.length && (!v.type || !t.targetSchoolTypes.includes(v.type))) return false;
  return true;
}

function liveWhere(now = new Date()): Prisma.AdvertisementWhereInput {
  return { isDeleted: false, status: "ACTIVE", startDate: { lte: now }, endDate: { gte: now } };
}

function serialize(ad: Advertisement) {
  const t = targetingOf(ad);
  return {
    ...ad,
    targetCities: t.targetCities,
    targetSchoolTypes: t.targetSchoolTypes,
    targetRoles: t.targetRoles,
    ctr: ad.impressionCount ? Number(((ad.clickCount / ad.impressionCount) * 100).toFixed(2)) : 0,
    isLive: ad.status === "ACTIVE" && !ad.isDeleted && ad.startDate <= new Date() && ad.endDate >= new Date(),
  };
}

/** Public view of an ad (no targeting internals, no counters). */
function publicView(ad: Advertisement) {
  return {
    id: ad.id,
    title: ad.title,
    description: ad.description,
    mediaType: ad.mediaType,
    imageUrl: ad.imageUrl,
    videoUrl: ad.videoUrl,
    linkUrl: ad.linkUrl,
    ctaLabel: ad.ctaLabel,
    advertiserName: ad.advertiserName,
    startDate: ad.startDate,
    endDate: ad.endDate,
    priority: ad.priority,
  };
}

function legacyAudience(roles: string[]): AdTargetAudience {
  return roles.length === 1 && ROLE_TO_AUDIENCE[roles[0]] ? ROLE_TO_AUDIENCE[roles[0]] : "ALL";
}

async function validateTenantIds(ids: string[] | undefined) {
  if (!ids?.length) return;
  const found = await prisma.tenant.count({ where: { id: { in: ids }, isDeleted: false } });
  if (found !== new Set(ids).size) throw ApiError.badRequest("One or more target schools do not exist", "INVALID_TARGET_SCHOOLS");
}

// ── Admin ──

export async function listAds(q: AdminListQuery) {
  const where: Prisma.AdvertisementWhereInput = { isDeleted: q.includeDeleted ? INCLUDING_DELETED.isDeleted : false };
  // An ad whose last day has passed counts as ended at once, not only after the nightly job has marked it.
  if (q.status === "EXPIRED") where.AND = [{ OR: [{ status: "EXPIRED" }, { status: "ACTIVE", endDate: { lt: new Date() } }] }];
  else if (q.status === "ACTIVE") Object.assign(where, { status: "ACTIVE", endDate: { gte: new Date() } });
  else if (q.status) where.status = q.status;
  if (q.search) {
    where.OR = [
      { title: { contains: q.search, mode: "insensitive" } },
      { advertiserName: { contains: q.search, mode: "insensitive" } },
    ];
  }
  const [total, rows] = await Promise.all([
    prisma.advertisement.count({ where }),
    prisma.advertisement.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
  ]);
  return { items: rows.map(serialize), total };
}

export async function getAd(id: string) {
  const ad = await prisma.advertisement.findFirst({ where: { id, ...INCLUDING_DELETED } });
  if (!ad) throw ApiError.notFound("Advertisement not found", "AD_NOT_FOUND");
  return ad;
}

export async function getAdForAdmin(id: string) {
  const ad = await getAd(id);
  const creator = await prisma.user.findUnique({ where: { id: ad.createdBy }, select: { id: true, uniqueId: true, firstName: true, lastName: true } });
  return { ...serialize(ad), creator };
}

export async function createAd(input: CreateAdInput, actorId: string, req?: Request) {
  await validateTenantIds(input.targetTenantIds);
  const { publish, targetCities, targetSchoolTypes, ...rest } = input;
  const ad = await prisma.advertisement.create({
    data: {
      ...rest,
      imageUrl: rest.imageUrl ?? null,
      videoUrl: rest.videoUrl ?? null,
      linkUrl: rest.linkUrl ?? null,
      ctaLabel: rest.ctaLabel ?? (rest.linkUrl ? "Learn more" : null),
      advertiserName: rest.advertiserName ?? null,
      targetCities,
      targetSchoolTypes,
      targetAudience: legacyAudience(rest.targetRoles),
      status: "DRAFT",
      createdBy: actorId,
    },
  });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "CREATE", entityType: "Advertisement", entityId: ad.id, newValues: { title: ad.title } });
  if (publish) return publishAd(ad.id, false, actorId, req);
  return { ad: serialize(ad), notification: null };
}

export async function updateAd(id: string, input: UpdateAdInput, req?: Request) {
  const ad = await getAd(id);
  if (ad.isDeleted) throw ApiError.badRequest("Restore is not supported for deleted ads", "AD_DELETED");
  await validateTenantIds(input.targetTenantIds);
  const start = input.startDate ?? ad.startDate;
  const end = input.endDate ?? ad.endDate;
  if (end <= start) throw ApiError.badRequest("endDate must be after startDate", "INVALID_DATES");
  const data: Prisma.AdvertisementUpdateInput = { ...input };
  if (input.targetRoles) data.targetAudience = legacyAudience(input.targetRoles);
  if (ad.status === "EXPIRED" && end > new Date()) data.status = "PAUSED"; // extended: re-publish explicitly
  const updated = await prisma.advertisement.update({ where: { id }, data });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "UPDATE", entityType: "Advertisement", entityId: id, newValues: input });
  return serialize(updated);
}

/** Ads go to the five school roles only (not van drivers or alumni) when no role is picked. */
const AD_DEFAULT_ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"] as const;
const adRolesOrDefault = (roles?: string[]) => (roles?.length ? roles : [...AD_DEFAULT_ROLES]) as AdTargeting["targetRoles"];

export async function previewAdAudience(t: Partial<AdTargeting>) {
  return previewAudience({
    tenantIds: t.targetTenantIds ?? [],
    cities: t.targetCities ?? [],
    provinces: t.targetProvinces ?? [],
    types: t.targetSchoolTypes ?? [],
    roles: adRolesOrDefault(t.targetRoles),
  });
}

async function notifyAudience(ad: Advertisement, actorId: string) {
  const t = targetingOf(ad);
  const recipients = await resolvePlatformAudience({
    tenantIds: t.targetTenantIds,
    cities: t.targetCities,
    provinces: t.targetProvinces,
    types: t.targetSchoolTypes,
    roles: adRolesOrDefault(t.targetRoles),
  });
  const summary = ad.description.length > 140 ? `${ad.description.slice(0, 137)}...` : ad.description;
  const result = await deliverNotifications({
    recipients,
    title: ad.advertiserName ? `${ad.advertiserName}: ${ad.title}` : ad.title,
    body: summary,
    type: "ADVERTISEMENT",
    priority: "LOW",
    senderId: actorId,
    channels: ["IN_APP", "PUSH"],
    data: { kind: "ad", adId: ad.id, screen: "ads", route: `/ads?adId=${ad.id}`, deepLink: `acadivo://ads/${ad.id}`, imageUrl: ad.imageUrl },
  });
  await prisma.advertisement.update({
    where: { id: ad.id },
    data: { notifiedAt: new Date(), notifiedCount: { increment: result.recipientCount } },
  });
  return result;
}

/**
 * Publish (status ACTIVE). If the ad is already running, targeted users are notified now;
 * if it starts in the future, `dispatchScheduledAdNotifications()` (cron) notifies them at start.
 */
export async function publishAd(id: string, renotify: boolean, actorId: string, req?: Request) {
  const ad = await getAd(id);
  if (ad.isDeleted) throw ApiError.badRequest("This ad was deleted", "AD_DELETED");
  const now = new Date();
  if (ad.endDate < now) throw ApiError.badRequest("This ad has already ended; change its end date first", "AD_ENDED");
  const published = await prisma.advertisement.update({
    where: { id },
    data: { status: "ACTIVE", publishedAt: ad.publishedAt ?? now },
  });
  let notification = null;
  if (published.startDate <= now && (!published.notifiedAt || renotify)) {
    notification = await notifyAudience(published, actorId);
  }
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "APPROVE", entityType: "Advertisement", entityId: id, newValues: { status: "ACTIVE", notified: notification?.recipientCount ?? 0 } });
  return { ad: serialize(await getAd(id)), notification };
}

export async function setAdStatus(id: string, status: Extract<AdStatus, "ACTIVE" | "PAUSED" | "ARCHIVED" | "DRAFT">, actorId: string, req?: Request) {
  if (status === "ACTIVE") return publishAd(id, false, actorId, req);
  const ad = await getAd(id);
  if (ad.isDeleted) throw ApiError.badRequest("This ad was deleted", "AD_DELETED");
  const updated = await prisma.advertisement.update({ where: { id }, data: { status } });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "UPDATE", entityType: "Advertisement", entityId: id, newValues: { status } });
  return { ad: serialize(updated), notification: null };
}

export async function deleteAd(id: string, req?: Request) {
  const ad = await getAd(id);
  if (ad.isDeleted) throw ApiError.notFound("Advertisement not found", "AD_NOT_FOUND");
  await prisma.advertisement.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), status: "ARCHIVED" } });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "DELETE", entityType: "Advertisement", entityId: id });
  return { id };
}

export async function getAdStats(id: string, days = 30) {
  const ad = await getAd(id);
  const since = new Date(Date.now() - days * DAY);
  const [byType, uniqueViewers, uniqueClickers, byRoleRows, byCityRows, daily] = await Promise.all([
    prisma.adImpression.groupBy({ by: ["impressionType"], where: { adId: id, isDeleted: false }, _count: { _all: true } }),
    prisma.adImpression.findMany({ where: { adId: id, impressionType: "VIEW", isDeleted: false }, distinct: ["userId"], select: { userId: true } }),
    prisma.adImpression.findMany({ where: { adId: id, impressionType: "CLICK", isDeleted: false }, distinct: ["userId"], select: { userId: true } }),
    prisma.$queryRaw<Array<{ role: string; type: string; count: number }>>`
      SELECT u."role"::text AS role, i."impressionType"::text AS type, COUNT(*)::int AS count
      FROM "AdImpression" i JOIN "User" u ON u."id" = i."userId"
      WHERE i."adId" = ${id} AND i."isDeleted" = false
      GROUP BY 1, 2`,
    prisma.$queryRaw<Array<{ city: string; type: string; count: number }>>`
      SELECT t."city" AS city, i."impressionType"::text AS type, COUNT(*)::int AS count
      FROM "AdImpression" i JOIN "Tenant" t ON t."id" = i."tenantId"
      WHERE i."adId" = ${id} AND i."isDeleted" = false
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 100`,
    prisma.$queryRaw<Array<{ day: Date; type: string; count: number }>>`
      SELECT date_trunc('day', i."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${SCHOOL_TIMEZONE}::text) AS day, i."impressionType"::text AS type, COUNT(*)::int AS count
      FROM "AdImpression" i
      WHERE i."adId" = ${id} AND i."isDeleted" = false AND i."createdAt" >= ${since}
      GROUP BY 1, 2 ORDER BY 1`,
  ]);
  const views = byType.find((r) => r.impressionType === "VIEW")?._count._all ?? 0;
  const clicks = byType.find((r) => r.impressionType === "CLICK")?._count._all ?? 0;
  const pivot = <K extends string>(rows: Array<Record<K, string> & { type: string; count: number }>, key: K) => {
    const m = new Map<string, { views: number; clicks: number }>();
    for (const r of rows) {
      const k = String(r[key]);
      const e = m.get(k) ?? { views: 0, clicks: 0 };
      if (r.type === "VIEW") e.views += Number(r.count);
      else e.clicks += Number(r.count);
      m.set(k, e);
    }
    return [...m.entries()].map(([k, v]) => ({ [key]: k, ...v }));
  };
  return {
    adId: id,
    title: ad.title,
    status: ad.status,
    notifiedCount: ad.notifiedCount,
    notifiedAt: ad.notifiedAt,
    impressions: views,
    clicks,
    uniqueViewers: uniqueViewers.length,
    uniqueClickers: uniqueClickers.length,
    ctr: views ? Number(((clicks / views) * 100).toFixed(2)) : 0,
    byRole: pivot(byRoleRows, "role"),
    byCity: pivot(byCityRows, "city"),
    daily: pivot(
      daily.map((d) => ({ day: d.day.toISOString().slice(0, 10), type: d.type, count: d.count })),
      "day"
    ),
  };
}

/** Cron: notify audiences of published ads whose start date has now arrived. */
export async function dispatchScheduledAdNotifications(now = new Date()) {
  const due = await prisma.advertisement.findMany({ where: { ...liveWhere(now), notifiedAt: null, publishedAt: { not: null } } });
  let notified = 0;
  for (const ad of due) notified += (await notifyAudience(ad, ad.createdBy)).recipientCount;
  return { ads: due.length, notified };
}

/** Cron: mark ACTIVE ads whose end date has passed as EXPIRED. */
export async function expireEndedAds(now = new Date()) {
  const res = await prisma.advertisement.updateMany({ where: { status: "ACTIVE", endDate: { lt: now }, isDeleted: false }, data: { status: "EXPIRED" } });
  return { expired: res.count };
}

// ── Users (Ads / Offers page) ──

export async function viewerContext(user: { role: string; tenantId: string | null }): Promise<ViewerContext> {
  if (!user.tenantId || user.role === "SUPER_ADMIN") return { role: user.role, tenantId: user.tenantId };
  const t = await prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { city: true, province: true, type: true } });
  return { role: user.role, tenantId: user.tenantId, city: t?.city, province: t?.province, type: t?.type };
}

/** All live ads that target this user, highest priority first. */
export async function getFeed(user: { userId: string; role: string; tenantId: string | null }, page: number, limit: number) {
  const ctx = await viewerContext(user);
  const live = await prisma.advertisement.findMany({
    where: liveWhere(),
    orderBy: [{ priority: "desc" }, { publishedAt: "desc" }, { createdAt: "desc" }],
    take: 1000,
  });
  const mine = live.filter((ad) => adMatchesViewer(ad, ctx));
  const pageItems = mine.slice((page - 1) * limit, page * limit);
  const clicked = pageItems.length
    ? await prisma.adImpression.findMany({
        where: { userId: user.userId, adId: { in: pageItems.map((a) => a.id) }, impressionType: "CLICK" },
        distinct: ["adId"],
        select: { adId: true },
      })
    : [];
  const clickedSet = new Set(clicked.map((c) => c.adId));
  return {
    items: pageItems.map((ad) => ({ ...publicView(ad), clicked: clickedSet.has(ad.id) })),
    total: mine.length,
  };
}

async function loadVisibleAd(id: string, user: { role: string; tenantId: string | null }) {
  const ad = await prisma.advertisement.findFirst({ where: { id, ...liveWhere() } });
  if (!ad) throw ApiError.notFound("This offer is not available", "AD_NOT_FOUND");
  const ctx = await viewerContext(user);
  if (!adMatchesViewer(ad, ctx)) throw ApiError.notFound("This offer is not available", "AD_NOT_FOUND");
  return ad;
}

export async function getFeedItem(id: string, user: { userId: string; role: string; tenantId: string | null }) {
  return publicView(await loadVisibleAd(id, user));
}

/** Record a VIEW or CLICK for the user. Super admin previews are not counted. */
export async function track(id: string, kind: "VIEW" | "CLICK", user: { userId: string; role: string; tenantId: string | null }) {
  const ad = await loadVisibleAd(id, user);
  if (user.role !== "SUPER_ADMIN" && user.tenantId) {
    await prisma.$transaction([
      prisma.adImpression.create({
        data: { adId: id, userId: user.userId, tenantId: user.tenantId, impressionType: kind, studentId: user.role === "STUDENT" ? user.userId : null },
      }),
      prisma.advertisement.update({
        where: { id },
        data: kind === "VIEW" ? { impressionCount: { increment: 1 } } : { clickCount: { increment: 1 } },
      }),
    ]);
  }
  return { adId: id, recorded: user.role !== "SUPER_ADMIN", linkUrl: ad.linkUrl };
}
