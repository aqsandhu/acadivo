/**
 * @file src/modules/super-admin/analytics.service.ts
 * @description Platform dashboard and analytics: schools by city/province/type/plan,
 * users by role, active users (DAU/WAU/MAU from last login), messages and notifications
 * sent, growth over time, and location breakdown.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { PLATFORM_TENANT_CODE } from "./platform.constants";
import { NOT_PLATFORM } from "./platform.helpers";
import type { AnalyticsQuery } from "./super-admin.validator";
import { SCHOOL_TIMEZONE, schoolDayBounds } from "../academic-common/dates";

const DAY = 86400000;

async function platformTenantIds(): Promise<string[]> {
  const rows = await prisma.tenant.findMany({
    where: { OR: [{ code: PLATFORM_TENANT_CODE }, { users: { some: { role: "SUPER_ADMIN" } } }], isDeleted: {} },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

function schoolUsers(excluded: string[]): Prisma.UserWhereInput {
  return { isDeleted: false, role: { not: "SUPER_ADMIN" }, ...(excluded.length ? { tenantId: { notIn: excluded } } : {}) };
}

const countMap = <T extends Record<string, any>>(rows: T[], key: keyof T) =>
  Object.fromEntries(rows.map((r) => [String(r[key] ?? "Unknown"), (r as any)._count._all as number]));

export async function getDashboard() {
  const excluded = await platformTenantIds();
  const now = Date.now();
  const userWhere = schoolUsers(excluded);
  const tenantWhere: Prisma.TenantWhereInput = { ...NOT_PLATFORM, isDeleted: false };
  const startOfDay = schoolDayBounds().start; // midnight in the school time zone

  const [byStatus, totalUsers, byRole, dau, mau, messagesToday, notificationsToday, expiring, recentSchools, byPlan] = await Promise.all([
    prisma.tenant.groupBy({ by: ["status"], where: tenantWhere, _count: { _all: true } }),
    prisma.user.count({ where: userWhere }),
    prisma.user.groupBy({ by: ["role"], where: userWhere, _count: { _all: true } }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: { gte: startOfDay } } }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: { gte: new Date(now - 30 * DAY) } } }),
    prisma.message.count({ where: { createdAt: { gte: startOfDay } } }),
    prisma.notification.count({ where: { createdAt: { gte: startOfDay } } }),
    prisma.schoolSubscription.count({
      where: { isDeleted: false, status: { in: ["ACTIVE", "TRIAL"] }, endDate: { gte: new Date(), lte: new Date(now + 30 * DAY) }, tenant: NOT_PLATFORM },
    }),
    prisma.tenant.findMany({
      where: tenantWhere,
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, code: true, city: true, type: true, status: true, subscriptionPlan: true, createdAt: true },
    }),
    prisma.tenant.groupBy({ by: ["subscriptionPlan"], where: tenantWhere, _count: { _all: true } }),
  ]);

  const statusCounts = countMap(byStatus, "status");
  const totalSchools = Object.values(statusCounts).reduce((a, b) => a + b, 0);
  return {
    schools: {
      total: totalSchools,
      active: statusCounts.ACTIVE ?? 0,
      inactive: statusCounts.INACTIVE ?? 0,
      suspended: statusCounts.SUSPENDED ?? 0,
      pending: statusCounts.PENDING ?? 0,
      byPlan: countMap(byPlan, "subscriptionPlan"),
    },
    users: { total: totalUsers, byRole: countMap(byRole, "role"), dau, mau },
    activityToday: { messages: messagesToday, notifications: notificationsToday },
    subscriptionsExpiringIn30Days: expiring,
    recentSchools,
  };
}

function resolveRange(q: AnalyticsQuery) {
  const to = q.to ?? new Date();
  const days = q.period === "7d" ? 7 : q.period === "90d" ? 90 : q.period === "1y" ? 365 : 30;
  const from = q.from ?? new Date(to.getTime() - days * DAY);
  const spanDays = (to.getTime() - from.getTime()) / DAY;
  const groupBy = q.groupBy ?? (spanDays <= 31 ? "day" : spanDays <= 120 ? "week" : "month");
  return { from, to, groupBy };
}

type Bucket = "day" | "week" | "month";

async function series(table: "Tenant" | "User" | "Message" | "Notification", unit: Bucket, from: Date, to: Date, excluded: string[]) {
  const extra =
    table === "Tenant"
      ? excluded.length
        ? Prisma.sql`AND "id" NOT IN (${Prisma.join(excluded)})`
        : Prisma.empty
      : table === "User"
        ? Prisma.sql`AND "role" <> 'SUPER_ADMIN'::"UserRole"`
        : Prisma.empty;
  const notExcluded =
    excluded.length && table !== "Tenant" ? Prisma.sql`AND "tenantId" NOT IN (${Prisma.join(excluded)})` : Prisma.empty;
  // createdAt is stored in UTC: group by the school's calendar (1 January, 2 am in Pakistan is still 31 December in UTC).
  const rows = await prisma.$queryRaw<Array<{ bucket: Date; count: number }>>(Prisma.sql`
    SELECT date_trunc(${unit}, "createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${SCHOOL_TIMEZONE}::text) AS bucket, COUNT(*)::int AS count
    FROM ${Prisma.raw(`"${table}"`)}
    WHERE "createdAt" >= ${from} AND "createdAt" <= ${to} AND "isDeleted" = false ${extra} ${notExcluded}
    GROUP BY 1 ORDER BY 1`);
  return rows.map((r) => ({ date: r.bucket.toISOString().slice(0, 10), count: Number(r.count) }));
}

export async function getAnalytics(q: AnalyticsQuery) {
  const { from, to, groupBy } = resolveRange(q);
  const excluded = await platformTenantIds();
  const userWhere = schoolUsers(excluded);
  const tenantWhere: Prisma.TenantWhereInput = { ...NOT_PLATFORM, isDeleted: false };
  const inRange = { gte: from, lte: to };
  const now = Date.now();
  const startOfDay = schoolDayBounds().start; // "today" = since midnight in the school time zone

  const [
    byStatus,
    byType,
    byCity,
    byProvince,
    byPlan,
    byRole,
    totalUsers,
    dau,
    wau,
    mau,
    neverLoggedIn,
    messagesTotal,
    messagesInRange,
    notificationsTotal,
    notificationsInRange,
    loginsInRange,
    newSchools,
    newUsers,
    usersPerTenant,
    tenants,
  ] = await Promise.all([
    prisma.tenant.groupBy({ by: ["status"], where: tenantWhere, _count: { _all: true } }),
    prisma.tenant.groupBy({ by: ["type"], where: tenantWhere, _count: { _all: true } }),
    prisma.tenant.groupBy({ by: ["city"], where: tenantWhere, _count: { _all: true }, orderBy: { _count: { city: "desc" } } }),
    prisma.tenant.groupBy({ by: ["province"], where: tenantWhere, _count: { _all: true } }),
    prisma.tenant.groupBy({ by: ["subscriptionPlan"], where: tenantWhere, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["role"], where: userWhere, _count: { _all: true } }),
    prisma.user.count({ where: userWhere }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: { gte: startOfDay } } }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: { gte: new Date(now - 7 * DAY) } } }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: { gte: new Date(now - 30 * DAY) } } }),
    prisma.user.count({ where: { ...userWhere, lastLoginAt: null } }),
    prisma.message.count({ where: { isDeleted: false } }),
    prisma.message.count({ where: { isDeleted: false, createdAt: inRange } }),
    prisma.notification.count({ where: { isDeleted: false } }),
    prisma.notification.count({ where: { isDeleted: false, createdAt: inRange } }),
    prisma.loginHistory.count({ where: { status: "SUCCESS", createdAt: inRange } }),
    prisma.tenant.count({ where: { ...tenantWhere, createdAt: inRange } }),
    prisma.user.count({ where: { ...userWhere, createdAt: inRange } }),
    prisma.user.groupBy({ by: ["tenantId"], where: userWhere, _count: { _all: true } }),
    prisma.tenant.findMany({ where: tenantWhere, select: { id: true, city: true, province: true } }),
  ]);

  const [schoolSeries, userSeries, messageSeries, notificationSeries] = await Promise.all([
    series("Tenant", groupBy, from, to, excluded),
    series("User", groupBy, from, to, excluded),
    series("Message", groupBy, from, to, excluded),
    series("Notification", groupBy, from, to, excluded),
  ]);

  // Location breakdown: schools + users per city (with province).
  const usersByTenant = new Map(usersPerTenant.map((r) => [r.tenantId, r._count._all]));
  const loc = new Map<string, { city: string; province: string | null; schools: number; users: number }>();
  for (const t of tenants) {
    const key = `${t.city.trim().toLowerCase()}|${(t.province ?? "").toLowerCase()}`;
    const row = loc.get(key) ?? { city: t.city.trim(), province: t.province, schools: 0, users: 0 };
    row.schools += 1;
    row.users += usersByTenant.get(t.id) ?? 0;
    loc.set(key, row);
  }

  return {
    range: { from, to, groupBy },
    schools: {
      total: tenants.length,
      newInRange: newSchools,
      byStatus: countMap(byStatus, "status"),
      byType: countMap(byType, "type"),
      byCity: countMap(byCity, "city"),
      byProvince: countMap(byProvince, "province"),
      byPlan: countMap(byPlan, "subscriptionPlan"),
    },
    users: {
      total: totalUsers,
      newInRange: newUsers,
      byRole: countMap(byRole, "role"),
      active: { dau, wau, mau },
      neverLoggedIn,
    },
    activity: {
      messages: { total: messagesTotal, inRange: messagesInRange },
      notifications: { total: notificationsTotal, inRange: notificationsInRange },
      logins: { inRange: loginsInRange },
    },
    growth: { schools: schoolSeries, users: userSeries, messages: messageSeries, notifications: notificationSeries },
    locations: [...loc.values()].sort((a, b) => b.schools - a.schools || b.users - a.users),
  };
}
